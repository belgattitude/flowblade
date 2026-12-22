import { setTimeout as sleep } from "node:timers/promises";

import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { type KyselyDatasource, QErrors } from "../../../src";
import {
  createPostgresDatasource,
  type PostgresE2eDb,
} from "./create-postgres-datasource.ts";

describe("Postgres e2e stream abort", () => {
  let ds: KyselyDatasource<PostgresE2eDb>;

  beforeAll(() => {
    ds = createPostgresDatasource(inject("postgres"));
  });

  afterAll(async () => {
    await ds.getConnection().destroy();
  });

  /** Runs for 4 seconds before its first row, `id` identifies it. */
  const slowQuery = (id: string) =>
    ds.queryBuilder.selectNoFrom([
      sql<string>`pg_sleep(4)::text`.as("slept"),
      sql<string>`${sql.lit(id)}::text`.as("id"),
    ]);

  const countRunning = async (id: string): Promise<number> => {
    const { data } = await ds.queryOneOrThrow(
      sql<{ count: number }>`
        SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE state = 'active' AND pid <> pg_backend_pid()
          AND query LIKE ${`%pg_sleep%${id}%`}`
    );
    return data.count;
  };

  const abortWhileRunning = async (
    id: string,
    strategy: "cancel query" | "kill session" | "ignore query"
  ) => {
    const controller = new AbortController();
    const reason = new Error("another source failed");
    const consuming = Array.fromAsync(
      ds.stream(slowQuery(id), {
        signal: controller.signal,
        inflightQueryAbortStrategy: strategy,
      })
    );
    // handled below, once aborted
    consuming.catch(() => undefined);
    await vi.waitFor(async () => {
      await expect(countRunning(id)).resolves.toBe(1);
    });
    controller.abort(reason);

    await expect(consuming).rejects.toBeInstanceOf(QErrors.Aborted);
    await expect(consuming).rejects.toMatchObject({ cause: reason });
  };

  it("should stop the query on the server with 'cancel query'", async () => {
    await abortWhileRunning("cancelled", "cancel query");

    await vi.waitFor(
      async () => {
        await expect(countRunning("cancelled")).resolves.toBe(0);
      },
      { timeout: 1500 }
    );

    // the connections of the pool are still usable (max: 6)
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        ds.queryOneOrThrow(sql<{ i: number }>`SELECT ${i}::int AS i`)
      )
    );

    expect(results.map(({ data }) => data.i)).toStrictEqual(
      Array.from({ length: 12 }, (_, i) => i)
    );
  });

  it("should stop the query and keep the pool usable with 'kill session'", async () => {
    const own = createPostgresDatasource(inject("postgres"), { max: 1 });
    const controller = new AbortController();
    const consuming = Array.fromAsync(
      own.stream(slowQuery("killed"), {
        signal: controller.signal,
        inflightQueryAbortStrategy: "kill session",
      })
    );
    consuming.catch(() => undefined);
    await vi.waitFor(async () => {
      await expect(countRunning("killed")).resolves.toBe(1);
    });
    controller.abort(new Error("stop"));

    await expect(consuming).rejects.toBeInstanceOf(QErrors.Aborted);

    // the only connection of the pool is given back
    const { data, error } = await own.query(
      sql<{ ok: number }>`SELECT 1 AS ok`,
      { timeout: 2000 }
    );

    expect(error).toBeUndefined();
    expect(data).toStrictEqual([{ ok: 1 }]);
    await expect(countRunning("killed")).resolves.toBe(0);

    await own.getConnection().destroy();
  });

  it("should leave the query running with 'ignore query'", async () => {
    await abortWhileRunning("ignored", "ignore query");
    await sleep(500);

    await expect(countRunning("ignored")).resolves.toBe(1);
  });

  it("should release the connection when aborted between two chunks", async () => {
    const controller = new AbortController();
    const query = ds.queryBuilder
      .selectFrom(sql<{ id: number }>`generate_series(1, 5000)`.as("t"))
      .select(sql<number>`t`.as("id"));
    let count = 0;
    const consume = async () => {
      for await (const _row of ds.stream(query, {
        chunkSize: 100,
        signal: controller.signal,
        inflightQueryAbortStrategy: "cancel query",
      })) {
        count++;
        if (count === 100) {
          controller.abort(new Error("stop"));
        }
      }
    };

    await expect(consume()).rejects.toBeInstanceOf(QErrors.Aborted);
    expect(count).toBe(100);

    const { data } = await ds.queryOneOrThrow(
      sql<{ ok: number }>`SELECT 1 AS ok`
    );

    expect(data.ok).toBe(1);
  });
});

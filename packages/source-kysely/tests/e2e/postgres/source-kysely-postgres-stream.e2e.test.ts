import { setTimeout as sleep } from "node:timers/promises";

import { sql } from "kysely";
import { Client } from "pg";
import Cursor from "pg-cursor";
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

  it("should stop a query aborted while it starts", async () => {
    const prepared = Promise.withResolvers<undefined>();
    const cancelled = Promise.withResolvers<undefined>();
    // Postgres prepares a cursor, then runs it: in between, it ignores the
    // cancellations
    class PausedCursor<TRow> extends Cursor<TRow> {
      constructor(text: string, values: unknown[]) {
        super(text, values);
        const read = this.read.bind(this) as (n: number) => Promise<TRow[]>;
        const pausedRead = async (maxRows: number) => {
          prepared.resolve(undefined);
          await cancelled.promise;
          return await read(maxRows);
        };
        this.read = pausedRead as typeof this.read;
      }
    }
    class ControlClient extends Client {
      override async end() {
        await super.end();
        cancelled.resolve(undefined);
      }
    }
    const own = createPostgresDatasource(inject("postgres"), {
      max: 1,
      controlClient: ControlClient,
      cursor: PausedCursor,
    });
    const controller = new AbortController();
    const consuming = Array.fromAsync(
      own.stream(slowQuery("starting"), {
        signal: controller.signal,
        inflightQueryAbortStrategy: "cancel query",
      })
    );
    consuming.catch(() => undefined);
    await prepared.promise;
    controller.abort(new Error("stop"));

    await expect(consuming).rejects.toBeInstanceOf(QErrors.Aborted);

    await cancelled.promise;
    // it runs for 4 seconds, its connection is given back before
    const { error } = await own.query(sql`SELECT 1 AS ok`, { timeout: 2500 });

    expect(error).toBeUndefined();

    await own.getConnection().destroy();
  });

  it("should not cancel a later run of the same query", async () => {
    const connected = Promise.withResolvers<undefined>();
    // opens its connection after the end of the aborted query
    class LateClient extends Client {
      override async connect() {
        await connected.promise;
        return await super.connect();
      }
    }
    const own = createPostgresDatasource(inject("postgres"), {
      max: 1,
      controlClient: LateClient,
    });
    const query = own.queryBuilder.selectNoFrom([
      sql<string>`pg_sleep(1)::text`.as("slept"),
      sql<string>`${sql.lit("later")}::text`.as("id"),
    ]);
    const waitForRunning = async (count: number) => {
      await vi.waitFor(
        async () => {
          await expect(countRunning("later")).resolves.toBe(count);
        },
        { timeout: 4000 }
      );
    };
    const read = (signal?: AbortSignal) =>
      Array.fromAsync(
        own.stream(query, {
          signal,
          inflightQueryAbortStrategy: "cancel query",
        })
      );

    await expect(read(AbortSignal.timeout(100))).rejects.toBeInstanceOf(
      QErrors.Aborted
    );

    await waitForRunning(0);
    // on the only connection of the pool
    const second = read();
    second.catch(() => undefined);
    await waitForRunning(1);
    connected.resolve(undefined);

    await expect(second).resolves.toStrictEqual([{ slept: "", id: "later" }]);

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

  describe("when the connection is lost", () => {
    let single: KyselyDatasource<PostgresE2eDb>;

    beforeAll(() => {
      single = createPostgresDatasource(inject("postgres"), { max: 1 });
    });

    afterAll(async () => {
      await single.getConnection().destroy();
    });

    /** Close the session of a query, like an administrator or a restart. */
    const terminate = async (id: string) => {
      const { data } = await ds.queryOrThrow(
        sql<{ terminated: boolean }>`
          SELECT pg_terminate_backend(pid) AS terminated FROM pg_stat_activity
          WHERE pid <> pg_backend_pid() AND query LIKE ${`%${id}%`}`
      );

      expect(data).toStrictEqual([{ terminated: true }]);
    };

    const expectUsable = async () => {
      const { data } = await single.queryOneOrThrow(
        sql<{ ok: number }>`SELECT 1 AS ok`,
        { timeout: 2000 }
      );

      expect(data.ok).toBe(1);
    };

    it("should fail a stream waiting for its rows", async () => {
      const consuming = Array.fromAsync(single.stream(slowQuery("lost")));
      // handled below, once lost
      consuming.catch(() => undefined);
      await vi.waitFor(async () => {
        await expect(countRunning("lost")).resolves.toBe(1);
      });
      await terminate("lost");

      await expect(consuming).rejects.toMatchObject({
        code: "QUERY_FAILED",
        // admin_shutdown
        cause: expect.objectContaining({ code: "57P01" }) as unknown,
      });

      await expectUsable();
    });

    it("should fail a stream lost between two chunks", async () => {
      const query = single.queryBuilder
        .selectFrom(sql<{ id: number }>`generate_series(1, 5000)`.as("t"))
        .select([
          sql<number>`t`.as("id"),
          sql<string>`'between chunks'::text`.as("name"),
        ]);
      let count = 0;
      const consume = async () => {
        for await (const _row of single.stream(query, { chunkSize: 100 })) {
          count++;
          if (count === 100) {
            await terminate("between chunks");
            await sleep(50);
          }
        }
      };

      await expect(consume()).rejects.toBeInstanceOf(QErrors.QueryFailed);
      expect(count).toBe(100);

      await expectUsable();
    });

    it("should fail a transaction lost between two queries", async () => {
      // `pg` would stop the process: vitest fails on an uncaught error
      const { error } = await single.transaction(async (tx) => {
        await tx.queryOrThrow(sql`SELECT 'idle in transaction'`);
        await terminate("idle in transaction");
        await sleep(50);
        await tx.queryOrThrow(sql`SELECT 1`);
      });

      expect(error?.code).toBe("TRANSACTION_FAILED");

      await expectUsable();
    });
  });
});

import type { DuckDBConnection } from "@duckdb/node-api";
import type { DatasourceInterface } from "@flowblade/core";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import { sql } from "@flowblade/sql-tag";
import type { Kysely } from "kysely";
import { describe, expect, vi } from "vitest";
import * as z from "zod";

import { createDummyKyselyDb } from "#tests/utils/create-dummy-kysely-db.ts";
import { createDuckTestIsolated } from "#tests/utils/duck-test.ts";

import { KyselyQueryWithZodSchema } from "../integrations/kysely/kysely-query-with-zod-schema.ts";
import { zodCodecs } from "../utils/zod-codecs.ts";
import { CrossQuery } from "./cross-query.ts";
import { kyselySource } from "./kysely-source.ts";

const it = createDuckTestIsolated();

type PgDB = { user: { id: number; name: string } };

type StreamOptions = { signal?: AbortSignal };

/**
 * A datasource whose streams wait for `open()` before giving their rows: the
 * id of the first row is the number of streams started so far.
 */
const createGatedDatasource = () => {
  const gate = Promise.withResolvers<undefined>();
  let reads = 0;
  const signals: (AbortSignal | undefined)[] = [];
  const stream = vi.fn<
    (query: unknown, options?: StreamOptions) => AsyncGenerator
  >(async function* rows(_query, options) {
    reads++;
    const id = reads;
    signals.push(options?.signal);
    await gate.promise;
    options?.signal?.throwIfAborted();
    yield { id, name: "a" };
  });
  return {
    ds: {
      queryBuilder: createDummyKyselyDb<PgDB>("postgresql"),
      stream,
    } as unknown as DatasourceInterface & { queryBuilder: Kysely<PgDB> },
    stream,
    signals,
    open: () => gate.resolve(undefined),
    fail: (error: Error) => gate.reject(error),
  };
};

type Gated = ReturnType<typeof createGatedDatasource>;

/** `getSchema` of the sources of a datasource, called to get their key. */
const schemaReads = new WeakMap<Gated["ds"], ReturnType<typeof vi.spyOn>[]>();

const usersSource = (ds: Gated["ds"], minId = 0) => {
  const source = kyselySource(ds, {
    query: (qb) =>
      qb.selectFrom("user").select(["id", "name"]).where("id", ">", minId),
    // a new instance each time, like a source created per request
    schema: z.strictObject({ id: z.int32(), name: z.string() }),
  });
  schemaReads.set(ds, [
    ...(schemaReads.get(ds) ?? []),
    vi.spyOn(source.source, "getSchema"),
  ]);
  return source;
};

const run = async (
  cross: CrossQuery,
  source: ReturnType<typeof usersSource>,
  signal?: AbortSignal
) =>
  await cross.query(
    cross.queryBuilder
      .with({ users: source })
      .sql(({ ref }) => sql<{ id: number }>`SELECT id FROM ${ref.users}`),
    signal === undefined ? {} : { signal }
  );

const countTables = async (conn: DuckDBConnection) => {
  const reader = await conn.runAndReadAll(
    "SELECT count(*) AS count FROM duckdb_tables()"
  );
  return Number(reader.getRowObjectsJS()[0]?.count);
};

const getOrigins = (results: Awaited<ReturnType<typeof run>>[]) =>
  results
    .map((r) => r.meta.getSpansByType("materialization")[0]?.origin ?? "none")
    .toSorted((a, b) => a.localeCompare(b));

/**
 * Wait for `count` streams, and for every call to start or join a load: it
 * does right after getting its key, in the same tick.
 */
const waitForStreams = async ({ ds, stream }: Gated, count: number) => {
  await vi.waitFor(() => {
    expect(stream).toHaveBeenCalledTimes(count);

    for (const getSchema of schemaReads.get(ds) ?? []) {
      expect(getSchema).toHaveBeenCalledWith();
    }
  });
};

describe("CrossQuery dedupeConcurrentLoads", () => {
  it("is off by default", async ({ conn }) => {
    const gated = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn });
    const runs = [
      run(cross, usersSource(gated.ds)),
      run(cross, usersSource(gated.ds)),
    ];
    await waitForStreams(gated, 2);
    gated.open();

    expect(getOrigins(await Promise.all(runs))).toStrictEqual([
      "loaded",
      "loaded",
    ]);

    await cross.close();
  });

  it("loads once for concurrent calls, then drops the table", async ({
    conn,
  }) => {
    const gated = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const runs = [
      run(cross, usersSource(gated.ds)),
      run(cross, usersSource(gated.ds)),
      run(cross, usersSource(gated.ds)),
    ];
    await waitForStreams(gated, 1);
    gated.open();
    const results = await Promise.all(runs);

    expect(results.map((r) => r.data)).toStrictEqual([
      [{ id: 1 }],
      [{ id: 1 }],
      [{ id: 1 }],
    ]);
    expect(getOrigins(results)).toStrictEqual(["deduped", "deduped", "loaded"]);
    expect(gated.stream).toHaveBeenCalledOnce();

    // dropped once, by the last call using it
    const dropped = results.map(
      (r) => r.meta.getSpansByType("cross-query:cleanup")[0]?.affectedRows
    );

    expect(dropped.toSorted((a, b) => Number(a) - Number(b))).toStrictEqual([
      0, 0, 1,
    ]);
    await expect(countTables(conn)).resolves.toBe(0);
    expect(cross.cache.size()).toBe(0);

    // nothing is kept: a later call reads again
    const later = await run(cross, usersSource(gated.ds));

    expect(later.data).toStrictEqual([{ id: 2 }]);
    expect(getOrigins([later])).toStrictEqual(["loaded"]);

    await cross.close();
  });

  it("only shares the loads of the sources with the same timeout", async ({
    conn,
  }) => {
    const gated = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const withTimeout = (timeout: number) => {
      return { ...usersSource(gated.ds), streamOptions: { timeout } };
    };
    const pending = Promise.all([
      run(cross, withTimeout(5000)),
      run(cross, withTimeout(5000)),
      run(cross, withTimeout(Infinity)),
    ]);
    await waitForStreams(gated, 2);
    gated.open();
    const results = await pending;

    expect(results.map(({ data }) => data)).toStrictEqual([
      [{ id: 1 }],
      [{ id: 1 }],
      [{ id: 2 }],
    ]);
    expect(
      gated.stream.mock.calls.map(
        ([, options]) => (options as { timeout?: number }).timeout
      )
    ).toStrictEqual([5000, Infinity]);
  });

  it("only shares the loads of the sources with the same abort strategy", async ({
    conn,
  }) => {
    const gated = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const withStrategy = (
      inflightQueryAbortStrategy: "cancel query" | "ignore query"
    ) => {
      return {
        ...usersSource(gated.ds),
        streamOptions: { inflightQueryAbortStrategy },
      };
    };
    const pending = Promise.all([
      run(cross, withStrategy("cancel query")),
      run(cross, withStrategy("cancel query")),
      run(cross, withStrategy("ignore query")),
    ]);
    await waitForStreams(gated, 2);
    gated.open();
    const results = await pending;

    expect(results.map(({ data }) => data)).toStrictEqual([
      [{ id: 1 }],
      [{ id: 1 }],
      [{ id: 2 }],
    ]);
    expect(gated.stream.mock.calls.map(([, options]) => options)).toStrictEqual(
      [
        expect.objectContaining({ inflightQueryAbortStrategy: "cancel query" }),
        expect.objectContaining({ inflightQueryAbortStrategy: "ignore query" }),
      ]
    );
  });

  it("keeps the timeout of a source in a call with a timeout", async ({
    conn,
  }) => {
    const gated = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const query = async (timeout?: number) =>
      await cross.query(
        cross.queryBuilder
          .with({
            users: {
              ...usersSource(gated.ds),
              streamOptions: { timeout: 5000 },
            },
          })
          .sql(({ ref }) => sql<{ id: number }>`SELECT id FROM ${ref.users}`),
        timeout === undefined ? {} : { timeout }
      );
    // the same timeout for the source: one load
    const pending = Promise.all([query(), query(60_000), query(Infinity)]);
    await waitForStreams(gated, 1);
    gated.open();
    await pending;

    expect(gated.stream).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ timeout: 5000 })
    );
  });

  it("replaces the default timeout of a source whose timeout is undefined", async ({
    conn,
  }) => {
    const gated = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const query = async (streamOptions: { timeout?: number | undefined }) =>
      await cross.query(
        cross.queryBuilder
          .with({ users: { ...usersSource(gated.ds), streamOptions } })
          .sql(({ ref }) => sql<{ id: number }>`SELECT id FROM ${ref.users}`),
        { timeout: 60_000 }
      );
    // the same thing, written differently: one load
    const pending = Promise.all([query({ timeout: undefined }), query({})]);
    await waitForStreams(gated, 1);
    gated.open();
    await pending;

    expect(gated.stream).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ timeout: Infinity })
    );
  });

  it("doesn't share the loads of the calls with and without a timeout", async ({
    conn,
  }) => {
    const gated = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const query = async (timeout?: number) =>
      await cross.query(
        cross.queryBuilder
          .with({ users: usersSource(gated.ds) })
          .sql(({ ref }) => sql<{ id: number }>`SELECT id FROM ${ref.users}`),
        timeout === undefined ? {} : { timeout }
      );
    const runs = [query(), query(Infinity), query(), query(60_000)];
    await waitForStreams(gated, 2);
    gated.open();
    const results = await Promise.all(runs);

    // the default timeout of the source only applies to the first one
    expect(
      gated.stream.mock.calls.map(
        ([, options]) => (options as { timeout?: number }).timeout
      )
    ).toStrictEqual([undefined, Infinity]);
    expect(getOrigins(results)).toStrictEqual([
      "deduped",
      "deduped",
      "loaded",
      "loaded",
    ]);

    await cross.close();
  });

  it("doesn't share between datasource instances, parameters or schemas", async ({
    conn,
  }) => {
    const a = createGatedDatasource();
    const b = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const otherSchema = kyselySource(a.ds, {
      query: (qb) =>
        qb.selectFrom("user").select(["id", "name"]).where("id", ">", 0),
      schema: z.strictObject({
        id: z.int32(),
        name: z.string().meta({ description: "other" }),
      }),
    });
    const runs = [
      run(cross, usersSource(a.ds)),
      run(cross, usersSource(a.ds, 5)),
      run(cross, otherSchema),
      run(cross, usersSource(b.ds)),
    ];
    await waitForStreams(a, 3);
    await waitForStreams(b, 1);
    a.open();
    b.open();

    expect(getOrigins(await Promise.all(runs))).toStrictEqual([
      "loaded",
      "loaded",
      "loaded",
      "loaded",
    ]);

    await cross.close();
  });

  it("doesn't give the error of an invalid schema to a valid one", async ({
    conn,
  }) => {
    const gated = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const withName = (name: z.ZodType) => {
      return {
        ...usersSource(gated.ds),
        source: new KyselyQueryWithZodSchema({
          query: gated.ds.queryBuilder
            .selectFrom("user")
            .select(["id", "name"]),
          schema: z.strictObject({ id: z.int32(), name }) as never,
        }),
      };
    };
    gated.open();
    // equal in JSON Schema, but a Date can't create a table
    const [invalid, valid] = await Promise.all([
      run(cross, withName(z.date().meta({ duckdbType: "VARIANT" }))),
      run(cross, withName(zodCodecs.variant)),
    ]);

    expect(invalid.error?.message).toContain("Date cannot be represented");
    expect(valid.error).toBeUndefined();

    await cross.close();
  });

  it("loads normally when a parameter can't be compared", async ({ conn }) => {
    class CustomId {
      readonly value = 1;
    }
    const gated = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const source = () =>
      usersSource(gated.ds, new CustomId() as unknown as number);
    const runs = [run(cross, source()), run(cross, source())];
    await waitForStreams(gated, 2);
    gated.open();

    expect(getOrigins(await Promise.all(runs))).toStrictEqual([
      "loaded",
      "loaded",
    ]);

    await cross.close();
  });

  it("keeps loading for the others when the call that started it aborts", async ({
    conn,
  }) => {
    const gated = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const controller = new AbortController();
    const first = run(cross, usersSource(gated.ds), controller.signal);
    await waitForStreams(gated, 1);
    const second = run(cross, usersSource(gated.ds));
    await waitForStreams(gated, 1);
    controller.abort(new Error("stop"));

    // it doesn't wait for the load
    const aborted = await first;

    expect(aborted.error?.code).toBe("ABORTED");
    expect(gated.signals[0]?.aborted).toBe(false);

    gated.open();
    const result = await second;

    expect(result.data).toStrictEqual([{ id: 1 }]);
    expect(gated.stream).toHaveBeenCalledOnce();
    await expect(countTables(conn)).resolves.toBe(0);

    await cross.close();
  });

  it("aborts the load when every call aborts", async ({ conn }) => {
    const gated = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const controller = new AbortController();
    const runs = [
      run(cross, usersSource(gated.ds), controller.signal),
      run(cross, usersSource(gated.ds), controller.signal),
    ];
    await waitForStreams(gated, 1);
    controller.abort(new Error("stop"));
    const results = await Promise.all(runs);

    expect(results.map((r) => r.error?.code)).toStrictEqual([
      "ABORTED",
      "ABORTED",
    ]);
    expect(gated.signals[0]?.aborted).toBe(true);

    gated.open();
    await cross.close();

    await expect(countTables(conn)).resolves.toBe(0);
  });

  it("gives a failure to every waiting call, the next one loads again", async ({
    conn,
  }) => {
    const failing = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const runs = [
      run(cross, usersSource(failing.ds)),
      run(cross, usersSource(failing.ds)),
    ];
    await waitForStreams(failing, 1);
    failing.fail(new Error("source is down"));
    const results = await Promise.all(runs);

    expect(results.map((r) => r.error?.code)).toStrictEqual([
      "QUERY_FAILED",
      "QUERY_FAILED",
    ]);
    expect(failing.stream).toHaveBeenCalledOnce();
    await expect(countTables(conn)).resolves.toBe(0);

    await run(cross, usersSource(failing.ds));

    expect(failing.stream).toHaveBeenCalledTimes(2);

    await cross.close();
  });

  it("doesn't share in a DuckDB transaction", async ({ conn }) => {
    const gated = createGatedDatasource();
    gated.open();
    const dsDuck = new DuckdbDatasource({ connection: conn });
    const cross = new CrossQuery({
      duckdb: dsDuck,
      dedupeConcurrentLoads: true,
    });
    const transaction = await dsDuck.transaction(async () => {
      const results = await Promise.all([
        run(cross, usersSource(gated.ds)),
        run(cross, usersSource(gated.ds)),
      ]);

      expect(getOrigins(results)).toStrictEqual(["loaded", "loaded"]);
    });

    expect(transaction.error).toBeUndefined();
    expect(gated.stream).toHaveBeenCalledTimes(2);

    await cross.close();
  });

  it("close() aborts the shared load and leaves no table", async ({ conn }) => {
    const gated = createGatedDatasource();
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const runs = [
      run(cross, usersSource(gated.ds)),
      run(cross, usersSource(gated.ds)),
    ];
    await waitForStreams(gated, 1);
    const closing = cross.close();
    const results = await Promise.all(runs);
    gated.open();
    await closing;

    expect(results.every((r) => r.error !== undefined)).toBe(true);
    expect(gated.signals[0]?.aborted).toBe(true);
    await expect(countTables(conn)).resolves.toBe(0);
  });

  it("keeps a shared load running when another source of one of its calls fails", async ({
    conn,
  }) => {
    const gated = createGatedDatasource();
    const failing = createGatedDatasource();
    const cross = new CrossQuery({
      duckdb: conn,
      concurrency: 2,
      dedupeConcurrentLoads: true,
    });
    const survivor = run(cross, usersSource(gated.ds));
    const failed = cross.query(
      cross.queryBuilder
        .with({ users: usersSource(gated.ds), broken: usersSource(failing.ds) })
        .sql(({ ref }) => sql<{ id: number }>`SELECT id FROM ${ref.users}`)
    );
    await waitForStreams(gated, 1);
    await waitForStreams(failing, 1);
    failing.fail(new Error("down"));

    const { error } = await failed;

    expect(error?.message).toMatch(/source 'broken'.*down/);
    expect(gated.signals[0]?.aborted).toBe(false);

    gated.open();

    const { data } = await survivor;

    expect(data).toStrictEqual([{ id: 1 }]);
    await expect(countTables(conn)).resolves.toBe(0);

    await cross.close();
  });
});

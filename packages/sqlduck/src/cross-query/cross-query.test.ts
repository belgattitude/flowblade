import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { DuckDBInstance } from "@duckdb/node-api";
import type { DuckDBConnection } from "@duckdb/node-api";
import { QErrors } from "@flowblade/core";
import type { DatasourceInterface } from "@flowblade/core";
import {
  DuckdbConnectionManager,
  DuckdbDatasource,
} from "@flowblade/source-duckdb";
import { sql } from "@flowblade/sql-tag";
import type { Kysely } from "kysely";
import { describe, expect, vi } from "vitest";
import * as z from "zod";

import { createDummyKyselyDb } from "#tests/utils/create-dummy-kysely-db.ts";
import { createDuckTest } from "#tests/utils/duck-test.ts";

import { QueryExporter } from "../export/query-exporter.ts";
import { DuckMemory } from "../helpers/duck-memory.ts";
import { NativeChunkAppenderStrategy } from "../loader/strategies/native-chunk-appender/native-chunk-appender-strategy.ts";
import { sqlduckDefaultLogtapeLogger } from "../logger/sqlduck-default-logtape-logger.ts";
import { getStatementInternals } from "./cross-query-statement.ts";
import { CrossQuery } from "./cross-query.ts";
import { kyselySource } from "./kysely-source.ts";
import type { CrossQueryStreamOptions } from "./types.ts";

const it = createDuckTest();

type PgDB = { user: { id: number; name: string } };
type MssqlDB = { order: { user_id: number; total: number } };

/**
 * The dummy driver returns no rows: `stream` is replaced by fake rows.
 */
/**
 * Fake of a flowblade datasource with a query builder (ie: `KyselyDatasource`).
 * The dummy driver returns no rows: `stream` yields fake rows.
 */
const createFakeDatasource = <
  TDatabase extends Record<string, Record<string, unknown>>,
>(
  type: "postgresql" | "mssql",
  stream: (...args: unknown[]) => AsyncGenerator
) => {
  const db = createDummyKyselyDb<TDatabase>(type);
  return {
    queryBuilder: db,
    stream: vi.fn<typeof stream>(stream),
  } as unknown as DatasourceInterface & {
    queryBuilder: Kysely<TDatabase>;
    stream: ReturnType<typeof vi.fn>;
  };
};

const createDatasources = (options?: {
  users?: (...args: unknown[]) => AsyncGenerator<{ id: number; name: string }>;
  orders?: () => AsyncGenerator<{ user_id: number; total: number }>;
}) => {
  return {
    dsPg: createFakeDatasource<PgDB>(
      "postgresql",
      options?.users ??
        async function* users() {
          yield { id: 1, name: "a" };
          yield { id: 2, name: "b" };
        }
    ),
    dsMssql: createFakeDatasource<MssqlDB>(
      "mssql",
      options?.orders ??
        async function* orders() {
          yield { user_id: 1, total: 10 };
          yield { user_id: 1, total: 5 };
          yield { user_id: 2, total: 7 };
        }
    ),
  };
};

type Datasources = ReturnType<typeof createDatasources>;

const createSources = (ds: ReturnType<typeof createDatasources>) => {
  return {
    users: kyselySource(ds.dsPg, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    }),
    orders: kyselySource(ds.dsMssql, {
      query: (qb) => qb.selectFrom("order").select(["user_id", "total"]),
      schema: z.strictObject({ user_id: z.int32(), total: z.int32() }),
    }),
  };
};

const countMaterializedTables = async (
  conn: DuckDBConnection
): Promise<number> => {
  const reader = await conn.runAndReadAll(
    "SELECT count(*) AS count FROM duckdb_tables() WHERE table_name LIKE '\\_mat\\_%' ESCAPE '\\'"
  );
  return Number(reader.getRowObjectsJS()[0]?.count);
};

describe("CrossQuery", () => {
  type Row = { name: string; total: number };
  type Refs = {
    ref: {
      users: ReturnType<typeof sql.raw>;
      orders: ReturnType<typeof sql.raw>;
    };
  };
  const joinSql = ({ ref }: Refs) =>
    sql<Row>`
      SELECT u.name, CAST(sum(o.total) AS INTEGER) AS total
      FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
      GROUP BY 1 ORDER BY 1`;
  const joinStatement = (cross: CrossQuery, ds: Datasources) =>
    cross.queryBuilder.with(createSources(ds)).sql(joinSql);
  const missingTableStatement = (cross: CrossQuery, ds: Datasources) =>
    cross.queryBuilder
      .with(createSources(ds))
      .sql(() => sql`SELECT * FROM missing_table`);
  const failingOrders = () =>
    createDatasources({
      // eslint-disable-next-line require-yield
      orders: async function* orders() {
        throw new Error("mssql is down");
      },
    });

  it("names the source queries after their alias", async ({ conn }) => {
    const ds = createDatasources();
    const cross = new CrossQuery({ duckdb: conn });

    await cross.query(joinStatement(cross, ds));

    expect(ds.dsPg.stream).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: "users" })
    );
    expect(ds.dsMssql.stream).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: "orders" })
    );
  });

  it("runs on the connections of a manager with ds.withConnection()", async ({
    conn,
  }) => {
    const manager = new DuckdbConnectionManager({
      instance: conn.instance,
      maxConnections: 2,
    });
    const ds = new DuckdbDatasource({ connection: manager });
    const run = async () =>
      await ds.withConnection(async (held) => {
        const cross = new CrossQuery({ duckdb: held });
        const { data } = await cross.queryOrThrow(
          joinStatement(cross, createDatasources())
        );
        return data;
      });

    const results = await Promise.all([run(), run(), run()]);

    expect(results).toStrictEqual(
      results.map(() => [
        { name: "a", total: 15 },
        { name: "b", total: 7 },
      ])
    );
    await expect(countMaterializedTables(conn)).resolves.toBe(0);

    await manager.close();
  });

  it("drops the tables of a stream before its connection is closed", async ({
    conn,
  }) => {
    const manager = new DuckdbConnectionManager({
      instance: conn.instance,
      maxConnections: 1,
    });
    const ds = new DuckdbDatasource({ connection: manager });
    const openStream = async (held: DuckdbDatasource) => {
      const cross = new CrossQuery({ duckdb: held });
      const stream = cross.stream(joinStatement(cross, createDatasources()));
      await stream.next();

      await expect(countMaterializedTables(conn)).resolves.toBe(2);

      return stream;
    };

    // left open at the end of the callback
    const left = await ds.withConnection(openStream);

    await expect(countMaterializedTables(conn)).resolves.toBe(0);
    await expect(left.next()).rejects.toBeInstanceOf(QErrors.Aborted);

    // left open by a callback that doesn't end when the manager closes
    const opened = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    const stuck = ds.withConnection(async (held) => {
      await openStream(held);
      opened.resolve(undefined);
      await gate.promise;
    });
    await opened.promise;
    await manager.close({ gracePeriodMs: 0 });

    await expect(countMaterializedTables(conn)).resolves.toBe(0);

    gate.resolve(undefined);
    await stuck;
  });

  it("drops the tables at the end of withConnection() with the outer datasource", async ({
    conn,
  }) => {
    const manager = new DuckdbConnectionManager({
      instance: conn.instance,
      maxConnections: 1,
    });
    const ds = new DuckdbDatasource({ connection: manager });
    // built once, on the datasource of the manager
    const cross = new CrossQuery({ duckdb: ds });
    const statement = joinStatement(cross, createDatasources());
    const queries: ReturnType<typeof cross.query>[] = [];

    await ds.withConnection(async () => {
      queries.push(cross.query(statement));
    });
    const [result] = await Promise.all(queries);

    expect(result?.error).toBeUndefined();
    await expect(countMaterializedTables(conn)).resolves.toBe(0);

    await ds.withConnection(async () => {
      await cross.stream(statement).next();
    });

    await expect(countMaterializedTables(conn)).resolves.toBe(0);

    await manager.close();
  });

  it("aborts a load and drops its table when the manager closes", async ({
    conn,
  }) => {
    const manager = new DuckdbConnectionManager({ instance: conn.instance });
    const ds = new DuckdbDatasource({ connection: manager });
    const loading = Promise.withResolvers<undefined>();
    const query = ds.withConnection(async (held) => {
      const cross = new CrossQuery({ duckdb: held });
      const endless = createDatasources({
        users: async function* users() {
          for (let id = 0; ; id++) {
            yield { id, name: "a" };
            loading.resolve(undefined);
            // oxlint-disable-next-line no-await-in-loop -- slow source
            await sleep(5);
          }
        },
      });
      return await cross.query(joinStatement(cross, endless));
    });
    await loading.promise;
    await manager.close({ gracePeriodMs: 0 });
    const { error } = await query;

    expect(error).toMatchObject({
      code: "ABORTED",
      cause: expect.objectContaining({ name: "DuckdbManagerClosedError" }),
    });
    await expect(countMaterializedTables(conn)).resolves.toBe(0);
  });

  it("joins sources of different datasources and drops the tables", async ({
    conn,
  }) => {
    const ds = createDatasources();
    const cross = new CrossQuery({ duckdb: conn });

    const result = await cross.query(joinStatement(cross, ds));

    expect(result.error).toBeUndefined();
    expect(result.data).toStrictEqual([
      { name: "a", total: 15 },
      { name: "b", total: 7 },
    ]);

    const spans = result.meta.getSpansByType("materialization");

    expect(spans).toHaveLength(2);
    expect(spans.map((span) => span.affectedRows)).toStrictEqual([2, 3]);
    expect(spans[0]?.tableName).toMatch(/^_mat_users_/);
    expect(spans[1]?.tableName).toMatch(/^_mat_orders_/);
    // every step: the sources, the duckdb query, the cleanup
    expect(result.meta.getSpans().map((span) => span.type)).toStrictEqual([
      "materialization",
      "materialization",
      "sql",
      "cross-query:cleanup",
    ]);
    expect(spans.map((span) => [span.alias, span.origin])).toStrictEqual([
      ["users", "loaded"],
      ["orders", "loaded"],
    ]);

    const [cleanup] = result.meta.getSpansByType("cross-query:cleanup");

    expect(cleanup?.affectedRows).toBe(2);
    expect(ds.dsPg.stream).toHaveBeenCalledOnce();
    expect(ds.dsMssql.stream).toHaveBeenCalledOnce();
    await expect(countMaterializedTables(conn)).resolves.toBe(0);
  });

  it("accepts the cache options of the statement", async ({ conn }) => {
    const ds = createDatasources();
    const cross = new CrossQuery({ duckdb: conn });

    const result = await cross.query(
      joinStatement(cross, ds).cache({ ttl: "30s" })
    );

    expect(result.error).toBeUndefined();
    expect(result.data).toHaveLength(2);
  });

  it("loads sources concurrently and with the given strategy", async ({
    conn,
  }) => {
    const ds = createDatasources();
    const strategy = new NativeChunkAppenderStrategy({ chunkSize: 512 });
    const open = vi.spyOn(strategy, "open");
    const cross = new CrossQuery({ duckdb: conn, strategy, concurrency: 2 });

    const result = await cross.query(joinStatement(cross, ds));

    expect(result.error).toBeUndefined();
    expect(result.data).toHaveLength(2);
    expect(open).toHaveBeenCalledTimes(2);
    expect(ds.dsPg.stream).toHaveBeenCalledWith(expect.anything(), {
      name: "users",
      chunkSize: 512,
      inflightQueryAbortStrategy: "cancel query",
      signal: expect.any(AbortSignal),
    });
    await expect(countMaterializedTables(conn)).resolves.toBe(0);
  });

  it("returns an error and drops the tables when a source fails", async ({
    conn,
  }) => {
    const cross = new CrossQuery({ duckdb: conn, concurrency: 2 });
    const build = vi.fn<typeof joinSql>(joinSql);
    const statement = cross.queryBuilder
      .with(createSources(failingOrders()))
      .sql(build);

    const result = await cross.query(statement);

    expect(result.error?.code).toBe("QUERY_FAILED");
    expect(result.error?.message).toMatch(
      /Can't materialize source 'orders' into table _mat_orders_\w+ - .*mssql is down/
    );
    expect(build).not.toHaveBeenCalled();
    await expect(countMaterializedTables(conn)).resolves.toBe(0);
    // the loads in progress are aborted by the failure: which sources are
    // done is timing dependent, the cleanup always ends the steps
    expect(result.meta.getSpans().at(-1)?.type).toBe("cross-query:cleanup");
  });

  it("keeps the steps done before a source fails in the meta", async ({
    conn,
  }) => {
    // one at a time: users is loaded when orders fails
    const cross = new CrossQuery({ duckdb: conn, concurrency: 1 });

    const result = await cross.query(joinStatement(cross, failingOrders()));

    expect(result.error?.code).toBe("QUERY_FAILED");
    expect(result.meta.getSpans().map((span) => span.type)).toStrictEqual([
      "materialization",
      "cross-query:cleanup",
    ]);
    expect(result.meta.getSpansByType("materialization")[0]).toMatchObject({
      alias: "users",
      origin: "loaded",
      affectedRows: 2,
    });
  });

  it("adds the steps to the meta of a failed query", async ({ conn }) => {
    const cross = new CrossQuery({ duckdb: conn });

    const result = await cross.query(
      missingTableStatement(cross, createDatasources())
    );

    expect(result.error?.code).toBe("QUERY_FAILED");
    expect(result.meta.getSpans().map((span) => span.type)).toStrictEqual([
      "materialization",
      "materialization",
      "sql",
      "cross-query:cleanup",
    ]);
  });

  describe("timeout", () => {
    const slowOrders = (delayMs: number) =>
      createDatasources({
        orders: async function* orders() {
          yield { user_id: 1, total: 10 };
          await sleep(delayMs);
          yield { user_id: 1, total: 5 };
        },
      });
    const timeoutError = {
      code: "ABORTED",
      cause: expect.objectContaining({ name: "TimeoutError" }),
    };

    it("covers the sources, and drops the tables", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const withDefault = new CrossQuery({
        duckdb: conn,
        defaultOptions: { query: { timeout: 20 }, stream: { timeout: 20 } },
      });

      const byOption = await cross.query(joinStatement(cross, slowOrders(60)), {
        timeout: 20,
        signal: new AbortController().signal,
      });
      const byDefault = await withDefault.query(
        joinStatement(withDefault, slowOrders(60))
      );

      expect(byOption.error).toMatchObject(timeoutError);
      expect(byDefault.error).toMatchObject(timeoutError);
      await expect(
        Array.fromAsync(
          withDefault.stream(joinStatement(withDefault, slowOrders(60)))
        )
      ).rejects.toMatchObject(timeoutError);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("prefers the timeout of the call", async ({ conn }) => {
      const cross = new CrossQuery({
        duckdb: conn,
        defaultOptions: { query: { timeout: 20 } },
      });

      const { error } = await cross.query(
        joinStatement(cross, slowOrders(60)),
        { timeout: Infinity }
      );

      expect(error).toBeUndefined();
    });

    it("replaces the default timeouts of the datasources", async ({ conn }) => {
      const cross = new CrossQuery({
        duckdb: new DuckdbDatasource({
          connection: conn,
          defaultOptions: { query: { timeout: 1 }, stream: { timeout: 1 } },
        }),
      });
      const slow = cross.queryBuilder
        .with(createSources(createDatasources()))
        .sql(
          () =>
            sql<{
              n: number;
            }>`SELECT count(*) AS n FROM range(50000000) t(i) WHERE i % 7 = 3`
        );

      const { error } = await cross.query(slow, { timeout: Infinity });
      const streamed = await Array.fromAsync(
        cross.stream(slow, { timeout: Infinity })
      );
      const byDatasource = await cross.query(slow);

      expect(error).toBeUndefined();
      expect(streamed).toHaveLength(1);
      expect(byDatasource.error?.code).toBe("ABORTED");
    });

    it("returns ABORTED when a source is aborted by its default timeout", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const reason = new DOMException("timeout", "TimeoutError");
      const statement = joinStatement(
        cross,
        createDatasources({
          // oxlint-disable-next-line require-yield -- fails first
          orders: async function* orders() {
            throw new QErrors.Aborted("timeout", { cause: reason });
          },
        })
      );

      const { error } = await cross.query(statement);

      expect(error?.code).toBe("ABORTED");
      expect(error?.cause).toBe(reason);
      await expect(
        Array.fromAsync(cross.stream(statement))
      ).rejects.toMatchObject({ code: "ABORTED", cause: reason });
    });

    it.each([false, true])(
      "doesn't wait long to drop the tables (dedupe: %s)",
      async (dedupeConcurrentLoads) => {
        const instance = await DuckDBInstance.create();
        const conn = await instance.connect();
        const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads });
        const held = Promise.withResolvers<undefined>();
        const controller = new AbortController();
        const other = new DuckdbDatasource({ connection: conn });
        let transaction: Promise<unknown> | undefined;
        const statement = cross.queryBuilder
          .with(createSources(createDatasources()))
          .sql(() => {
            // takes the connection once the sources are loaded
            transaction = other.transaction(async () => {
              await held.promise;
            });
            setTimeout(() => {
              controller.abort(new Error("stop"));
            }, 20);
            return sql`SELECT 1 AS one`;
          });
        // not the lock of the connection: its queries are run right away
        const pending = cross.query(statement, { signal: controller.signal });

        const first = await Promise.race([pending, sleep(3500, "stuck")]);
        held.resolve(undefined);
        await transaction;
        const { error, meta } = await pending;

        expect(first).not.toBe("stuck");
        expect(error?.code).toBe("ABORTED");
        // not dropped yet: not counted
        expect(meta.getSpansByType("cross-query:cleanup")).toStrictEqual([
          expect.objectContaining({ affectedRows: 0 }),
        ]);

        await expect
          .poll(async () => await countMaterializedTables(conn))
          .toBe(0);

        conn.closeSync();
        instance.closeSync();
      }
    );

    it("waits for the tables of an aborted call to close, but not for long", async ({
      conn,
    }) => {
      const warn = vi.spyOn(sqlduckDefaultLogtapeLogger, "warn");
      const cross = new CrossQuery({ duckdb: conn });
      const held = Promise.withResolvers<undefined>();
      const controller = new AbortController();
      let transaction: Promise<unknown> | undefined;
      const statement = cross.queryBuilder
        .with(createSources(createDatasources()))
        .sql(() => {
          transaction = new DuckdbDatasource({ connection: conn }).transaction(
            async () => {
              await held.promise;
            }
          );
          controller.abort(new Error("stop"));
          return sql`SELECT 1 AS one`;
        });
      await cross.query(statement, { signal: controller.signal });

      await expect(
        Promise.race([cross.close(), sleep(3500, "stuck")])
      ).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining("still to drop"),
        { count: 2 }
      );

      const closing = cross.close();

      await expect(Promise.race([closing, sleep(50, "waiting")])).resolves.toBe(
        "waiting"
      );

      held.resolve(undefined);
      await closing;

      await expect(countMaterializedTables(conn)).resolves.toBe(0);

      await transaction;
      warn.mockRestore();
    });

    it("doesn't wait for a transaction to attach the file of the storage", async ({
      conn,
    }) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), "cross-query-"));
      const cross = new CrossQuery({
        duckdb: conn,
        storage: { file: path.join(directory, "storage.db") },
      });
      const begun = Promise.withResolvers<undefined>();
      const gate = Promise.withResolvers<undefined>();
      const transaction = new DuckdbDatasource({
        connection: conn,
      }).transaction(async () => {
        begun.resolve(undefined);
        await gate.promise;
      });
      await begun.promise;
      const statement = joinStatement(cross, createDatasources());

      const outcome = await Promise.race([
        cross.query(statement, { timeout: 20 }),
        sleep(4000, "waiting"),
      ]);
      gate.resolve(undefined);
      await transaction;

      expect(outcome).toMatchObject({ error: { code: "ABORTED" } });

      // attached meanwhile
      const { error, meta } = await cross.query(statement);

      expect(error).toBeUndefined();
      expect(meta.getSpans().map(({ type }) => type)).not.toContain(
        "cross-query:attach"
      );

      await cross.close();
      await rm(directory, { recursive: true, force: true });
    });

    it("doesn't wait for a transaction to drop the tables once expired", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const gate = Promise.withResolvers<undefined>();
      const transactions: Promise<unknown>[] = [];
      const runAndReadAll = conn.runAndReadAll.bind(conn);
      const spy = vi
        .spyOn(conn, "runAndReadAll")
        .mockImplementation(async (query, ...args) => {
          if (query.includes("GROUP BY")) {
            // the next one on the connection, before the drop of the tables
            transactions.push(
              new DuckdbDatasource({ connection: conn }).transaction(
                async () => {
                  await gate.promise;
                }
              )
            );
          }
          return await runAndReadAll(query, ...args);
        });

      const outcome = await Promise.race([
        cross.query(joinStatement(cross, createDatasources()), {
          timeout: 1500,
        }),
        sleep(4000, "waiting"),
      ]);
      gate.resolve(undefined);
      await Promise.all(transactions);
      spy.mockRestore();

      expect(transactions).toHaveLength(1);
      expect(outcome).toMatchObject({ error: undefined });

      // dropped after the transaction
      await expect.poll(() => countMaterializedTables(conn)).toBe(0);
    });

    it("doesn't wait for a transaction holding the connection", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const statement = joinStatement(cross, createDatasources());
      const held = Promise.withResolvers<undefined>();
      const transaction = new DuckdbDatasource({
        connection: conn,
      }).transaction(async () => {
        await held.promise;
      });
      const start = Date.now();

      const { error } = await cross.query(statement, { timeout: 20 });
      const waitedMs = Date.now() - start;
      held.resolve(undefined);
      await transaction;

      expect(error).toMatchObject(timeoutError);
      expect(waitedMs).toBeLessThan(3000);
      await expect
        .poll(async () => await countMaterializedTables(conn))
        .toBe(0);
    });

    it("refuses an invalid timeout", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });

      const { error } = await cross.query(
        joinStatement(cross, createDatasources()),
        { timeout: -1 }
      );

      expect(error?.code).toBe("QUERY_FAILED");
      expect(
        () =>
          new CrossQuery({
            duckdb: conn,
            defaultOptions: { query: { timeout: -1 } },
          })
      ).toThrow(/Invalid timeout '-1'/);
    });
  });

  describe("cancellation of the other sources", () => {
    /** `orders` fails once `users` is waiting for its database. */
    const failWhileUsersWait = () => {
      const started = Promise.withResolvers<undefined>();
      const seen: { signal?: AbortSignal } = {};
      const ds = createDatasources({
        // oxlint-disable-next-line require-yield -- waits until aborted
        users: async function* users(...args: unknown[]) {
          const { signal } = args[1] as { signal: AbortSignal };
          seen.signal = signal;
          started.resolve(undefined);
          await sleep(60_000, undefined, { signal });
        },
        // oxlint-disable-next-line require-yield -- fails before its first row
        orders: async function* orders() {
          await started.promise;
          throw new Error("mssql is down");
        },
      });
      return { ds, seen };
    };

    it.for([
      ["without signal", undefined],
      ["with a custom signal", new AbortController().signal],
    ] as const)(
      "cancels the running source and reports the failed one %s",
      async ([, signal], { conn }) => {
        const { ds, seen } = failWhileUsersWait();
        const cross = new CrossQuery({ duckdb: conn, concurrency: 2 });

        const result = await cross.query(
          joinStatement(cross, ds),
          signal === undefined ? {} : { signal }
        );

        expect(result.error?.code).toBe("QUERY_FAILED");
        expect(result.error?.message).toMatch(
          /Can't materialize source 'orders' .*mssql is down/
        );
        expect(seen.signal?.reason).toMatchObject({
          message: "Source 'orders' failed",
          cause: expect.objectContaining({
            message: expect.stringContaining("mssql is down"),
          }),
        });
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
      }
    );

    it("doesn't start the sources waiting for their turn", async ({ conn }) => {
      const ds = failingOrders();
      const { users, orders } = createSources(ds);
      const cross = new CrossQuery({ duckdb: conn, concurrency: 1 });

      const { error } = await cross.query(
        cross.queryBuilder.with({ orders, users }).sql(joinSql)
      );

      expect(error?.code).toBe("QUERY_FAILED");
      expect(ds.dsPg.stream).not.toHaveBeenCalled();
    });

    it("doesn't cancel the queries of a transaction by default", async () => {
      const db = createDummyKyselyDb<PgDB>("postgresql");
      const params = {
        query: (qb: Kysely<PgDB>) => qb.selectFrom("user").select(["id"]),
        schema: z.strictObject({ id: z.int32() }),
      };
      const options = await db.transaction().execute(async (trx) => {
        const ds = {
          queryBuilder: trx as Kysely<PgDB>,
        } as unknown as DatasourceInterface & { queryBuilder: Kysely<PgDB> };
        await Promise.resolve();
        const configured = {
          ...ds,
          getDefaultStreamAbortStrategy: () => "cancel query" as const,
        };
        return [
          kyselySource(ds, params).streamOptions,
          // the default of the datasource, inherited by its transactions
          kyselySource(configured, params).streamOptions,
          kyselySource(ds, {
            ...params,
            inflightQueryAbortStrategy: "cancel query",
          }).streamOptions,
        ];
      });

      expect(options).toStrictEqual([
        { inflightQueryAbortStrategy: "ignore query" },
        { inflightQueryAbortStrategy: "ignore query" },
        { inflightQueryAbortStrategy: "cancel query" },
      ]);
    });

    it("asks kysely to cancel the query on the database, unless configured", async ({
      conn,
    }) => {
      const ds = createDatasources();
      const { users } = createSources(ds);
      const orders = kyselySource(ds.dsMssql, {
        query: (qb) => qb.selectFrom("order").select(["user_id", "total"]),
        schema: z.strictObject({ user_id: z.int32(), total: z.int32() }),
        inflightQueryAbortStrategy: "ignore query",
      });
      const cross = new CrossQuery({ duckdb: conn });

      await cross.query(
        cross.queryBuilder.with({ users, orders }).sql(joinSql)
      );

      expect(ds.dsPg.stream).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ inflightQueryAbortStrategy: "cancel query" })
      );
      expect(ds.dsMssql.stream).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ inflightQueryAbortStrategy: "ignore query" })
      );
    });
  });

  it("keeps the abort strategy configured in the datasource", () => {
    const ds = createDatasources();
    const source = kyselySource(
      Object.assign(ds.dsPg, {
        getDefaultStreamAbortStrategy: () => "ignore query" as const,
      }),
      {
        query: (qb) => qb.selectFrom("user").select(["id", "name"]),
        schema: z.strictObject({ id: z.int32(), name: z.string() }),
      }
    );

    expect(source.streamOptions).toStrictEqual({
      inflightQueryAbortStrategy: "ignore query",
    });
  });

  describe("abort", () => {
    it("returns ABORTED with the reason when the signal is already aborted", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const reason = new Error("stop");

      const result = await cross.query(
        joinStatement(cross, createDatasources()),
        { signal: AbortSignal.abort(reason) }
      );

      expect(result.error?.code).toBe("ABORTED");
      expect(result.error?.cause).toBe(reason);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("returns ABORTED when aborted while a source is streaming", async ({
      conn,
    }) => {
      const controller = new AbortController();
      const ds = createDatasources({
        orders: async function* orders() {
          yield { user_id: 1, total: 10 };
          controller.abort(new Error("client left"));
          yield { user_id: 1, total: 5 };
        },
      });
      const cross = new CrossQuery({ duckdb: conn });
      const build = vi.fn<typeof joinSql>(joinSql);
      const statement = cross.queryBuilder.with(createSources(ds)).sql(build);

      const result = await cross.query(statement, {
        signal: controller.signal,
      });

      expect(result.error?.code).toBe("ABORTED");
      expect(build).not.toHaveBeenCalled();
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });
  });

  describe("queryOrThrow", () => {
    it("returns the data and the meta", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });

      const { data, meta } = await cross.queryOrThrow(
        joinStatement(cross, createDatasources())
      );

      expect(data).toStrictEqual([
        { name: "a", total: 15 },
        { name: "b", total: 7 },
      ]);
      expect(meta.getSpansByType("materialization")).toHaveLength(2);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("throws QueryFailed when a source fails", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });

      const error = await cross
        .queryOrThrow(joinStatement(cross, failingOrders()))
        .catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.QueryFailed);
      expect((error as Error).message).toMatch(/mssql is down/);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("throws Aborted when aborted", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const reason = new Error("stop");

      const error = await cross
        .queryOrThrow(joinStatement(cross, createDatasources()), {
          signal: AbortSignal.abort(reason),
        })
        .catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.Aborted);
      expect((error as Error).cause).toBe(reason);
    });

    it("honours the onError factory", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const custom = new Error("custom");

      await expect(
        cross.queryOrThrow(joinStatement(cross, failingOrders()), {
          onError: () => custom,
        })
      ).rejects.toBe(custom);
    });

    it("honours defaultOptions.queryOrThrow", async ({ conn }) => {
      const custom = new Error("from default options");
      const cross = new CrossQuery({
        duckdb: conn,
        defaultOptions: { queryOrThrow: { onError: () => custom } },
      });

      await expect(
        cross.queryOrThrow(joinStatement(cross, failingOrders()))
      ).rejects.toBe(custom);
    });
  });

  describe("queryOne and queryOneOrThrow", () => {
    const userById = (cross: CrossQuery, id: number) =>
      cross.queryBuilder
        .with({ users: createSources(createDatasources()).users })
        .sql(
          ({ ref }) =>
            sql<{ id: number; name: string }>`
              SELECT id, name FROM ${ref.users} WHERE id = ${id}`
        );
    const allUsers = (cross: CrossQuery) =>
      cross.queryBuilder
        .with({ users: createSources(createDatasources()).users })
        .sql(
          ({ ref }) =>
            sql<{ id: number }>`SELECT id FROM ${ref.users} ORDER BY id`
        );

    it("queryOne returns the row", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });

      const result = await cross.queryOne(userById(cross, 1));

      expect(result.error).toBeUndefined();
      expect(result.data).toStrictEqual({ id: 1, name: "a" });
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("queryOne returns null when there is no row", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });

      const result = await cross.queryOne(userById(cross, 99));

      expect(result.error).toBeUndefined();
      expect(result.data).toBeNull();
    });

    it("queryOne returns TOO_MANY_RESULTS for several rows", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });

      const result = await cross.queryOne(allUsers(cross));

      expect(result.error?.code).toBe("TOO_MANY_RESULTS");
    });

    it("queryOneOrThrow returns the row", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });

      const { data, meta } = await cross.queryOneOrThrow(userById(cross, 2));

      expect(data).toStrictEqual({ id: 2, name: "b" });
      expect(meta.getSpansByType("materialization")).toHaveLength(1);
    });

    it("queryOneOrThrow throws NoResult without row", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });

      await expect(
        cross.queryOneOrThrow(userById(cross, 99))
      ).rejects.toBeInstanceOf(QErrors.NoResult);
    });

    it("queryOneOrThrow returns the defaultValue without row", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });

      const { data } = await cross.queryOneOrThrow(userById(cross, 99), {
        defaultValue: null,
      });

      expect(data).toBeNull();
    });

    it("queryOneOrThrow throws TooManyResults for several rows", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });

      await expect(
        cross.queryOneOrThrow(allUsers(cross))
      ).rejects.toBeInstanceOf(QErrors.TooManyResults);
    });
  });

  describe("stream", () => {
    const streamUsers = (cross: CrossQuery, ds = createDatasources()) =>
      cross.queryBuilder
        .with({ users: createSources(ds).users })
        .sql(
          ({ ref }) =>
            sql<{ id: number }>`SELECT id FROM ${ref.users} ORDER BY id`
        );

    it("streams the rows then drops the tables", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const rows: { id: number }[] = [];

      for await (const row of cross.stream(streamUsers(cross))) {
        rows.push(row);
      }

      expect(rows).toStrictEqual([{ id: 1 }, { id: 2 }]);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("accepts the name and chunkSize options", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });

      const rows = await Array.fromAsync(
        cross.stream(streamUsers(cross), { name: "users-stream", chunkSize: 1 })
      );

      expect(rows).toStrictEqual([{ id: 1 }, { id: 2 }]);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    // a stream left open blocks its connection ("Resource In Use Error")
    const expectConnectionUsable = async (conn: DuckDBConnection) => {
      const reader = await conn.runAndReadAll("SELECT 1 AS x");

      expect(reader.getRowObjectsJS()).toStrictEqual([{ x: 1 }]);
    };

    it("drops the tables and frees the connection on break", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });

      for await (const row of cross.stream(streamUsers(cross))) {
        expect(row).toStrictEqual({ id: 1 });

        break;
      }

      await expect(countMaterializedTables(conn)).resolves.toBe(0);

      await expectConnectionUsable(conn);
    });

    it("drops the tables and frees the connection when the loop body throws", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const statement = streamUsers(cross);

      await expect(
        (async () => {
          for await (const row of cross.stream(statement)) {
            expect(row).toStrictEqual({ id: 1 });

            throw new Error("consumer failed");
          }
        })()
      ).rejects.toThrow("consumer failed");

      await expect(countMaterializedTables(conn)).resolves.toBe(0);

      await expectConnectionUsable(conn);
    });

    describe("when the consumer stops reading", () => {
      const expectReleased = async (conn: DuckDBConnection) => {
        await vi.waitFor(async () => {
          await expect(countMaterializedTables(conn)).resolves.toBe(0);
        });
        await expectConnectionUsable(conn);
      };

      it("releases the tables and the connection after idleTimeoutMs", async ({
        conn,
      }) => {
        const cross = new CrossQuery({ duckdb: conn });
        const stream = cross.stream(streamUsers(cross), { idleTimeoutMs: 20 });

        await expect(stream.next()).resolves.toMatchObject({
          value: { id: 1 },
        });

        // paused: nothing reads the stream anymore
        await expectReleased(conn);

        const error = await stream.next().catch((error_: unknown) => error_);

        expect(error).toBeInstanceOf(QErrors.Aborted);
        expect(error).toMatchObject({
          message: expect.stringContaining("Stream left unread for 20ms"),
          cause: expect.objectContaining({ name: "TimeoutError" }),
        });
      });

      it("uses the default idleTimeoutMs of the instance", async ({ conn }) => {
        const cross = new CrossQuery({
          duckdb: conn,
          defaultOptions: { stream: { idleTimeoutMs: 20 } },
        });
        const stream = cross.stream(streamUsers(cross));
        await stream.next();

        await expectReleased(conn);
      });

      it("releases as soon as the signal or the timeout aborts", async ({
        conn,
      }) => {
        const cross = new CrossQuery({ duckdb: conn });
        const controller = new AbortController();
        const reason = new Error("client left");
        const bySignal = cross.stream(streamUsers(cross), {
          signal: controller.signal,
        });
        await bySignal.next();
        controller.abort(reason);
        await expectReleased(conn);

        await expect(bySignal.next()).rejects.toMatchObject({
          code: "ABORTED",
          cause: reason,
        });

        // long enough to read a first row on a slow machine
        const byTimeout = cross.stream(streamUsers(cross), { timeout: 1000 });
        await byTimeout.next();
        await vi.waitFor(
          async () => {
            await expect(countMaterializedTables(conn)).resolves.toBe(0);
          },
          { timeout: 4000 }
        );

        await expect(byTimeout.next()).rejects.toMatchObject({
          code: "ABORTED",
          cause: expect.objectContaining({ name: "TimeoutError" }),
        });
      });

      describe("in a transaction", () => {
        /** Insert a row, read one row of a stream, then end the stream. */
        const insertAndStream = async (
          conn: DuckDBConnection,
          options: CrossQueryStreamOptions,
          end: (stream: AsyncIterator<unknown>) => Promise<unknown>
        ) => {
          const ds = new DuckdbDatasource({ connection: conn });
          await ds.queryOrThrow(sql`CREATE OR REPLACE TABLE audit (id INT)`);
          const { error } = await ds.transaction(async (tx) => {
            await tx.queryOrThrow(sql`INSERT INTO audit VALUES (1)`);
            const cross = new CrossQuery({ duckdb: tx.getConnection() });
            const stream = cross.stream(streamUsers(cross), options);
            await stream.next();
            await end(stream);
          });
          const { data } = await ds.queryOrThrow(sql`FROM audit`);
          return { code: error?.code, committed: data.length };
        };
        /** The callback ignores the error of the stream. */
        const readLater = async (stream: AsyncIterator<unknown>) => {
          await sleep(100);
          return await stream.next().catch((error: unknown) => error);
        };

        // like a query, or a stream of the datasource
        it("prevents the commit when aborted while paused", async ({
          conn,
        }) => {
          const controller = new AbortController();
          const bySignal = await insertAndStream(
            conn,
            { signal: controller.signal },
            async (stream) => {
              controller.abort(new Error("client left"));
              return await readLater(stream);
            }
          );
          const byIdle = await insertAndStream(
            conn,
            { idleTimeoutMs: 20 },
            readLater
          );

          expect([bySignal, byIdle]).toStrictEqual([
            { code: "TRANSACTION_FAILED", committed: 0 },
            { code: "TRANSACTION_FAILED", committed: 0 },
          ]);
        });

        it("commits when the consumer stops reading", async ({ conn }) => {
          await expect(
            insertAndStream(conn, {}, async (stream) => await stream.return?.())
          ).resolves.toStrictEqual({ code: undefined, committed: 1 });
        });
      });

      it("releases on close()", async ({ conn }) => {
        const cross = new CrossQuery({ duckdb: conn });
        const stream = cross.stream(streamUsers(cross));
        await stream.next();

        await cross.close();

        await expect(countMaterializedTables(conn)).resolves.toBe(0);

        await expectConnectionUsable(conn);

        await expect(stream.next()).rejects.toThrow("CrossQuery closed");
      });

      it("releases after the default stream timeout of the DuckDB datasource", async ({
        conn,
      }) => {
        const cross = new CrossQuery({
          duckdb: new DuckdbDatasource({
            // the limit belongs to the connection, not to the datasource
            connection: await conn.instance.connect(),
            idleTimeoutMs: Infinity,
            defaultOptions: { stream: { timeout: 1000 } },
          }),
        });
        const stream = cross.stream(streamUsers(cross), {
          idleTimeoutMs: Infinity,
        });
        await stream.next();
        await vi.waitFor(
          async () => {
            await expect(countMaterializedTables(conn)).resolves.toBe(0);
          },
          { timeout: 4000 }
        );

        await expect(stream.next()).rejects.toMatchObject({
          code: "ABORTED",
          cause: expect.objectContaining({ name: "TimeoutError" }),
        });
      });

      it("doesn't wait for a transaction once left unread", async ({
        conn,
      }) => {
        const cross = new CrossQuery({ duckdb: conn });
        const stream = cross.stream(streamUsers(cross), { idleTimeoutMs: 50 });
        await stream.next();
        const held = Promise.withResolvers<undefined>();
        const began = Promise.withResolvers<undefined>();
        // takes the connection as soon as the stream is closed
        const transaction = new DuckdbDatasource({
          connection: conn,
        }).transaction(async () => {
          began.resolve(undefined);
          await held.promise;
        });
        await began.promise;

        const read = stream.next().catch((error_: unknown) => error_);
        const first = await Promise.race([
          Promise.all([read, cross.close()]),
          sleep(3500, "stuck"),
        ]);
        held.resolve(undefined);
        await transaction;

        expect(first).not.toBe("stuck");
        await expect(read).resolves.toBeInstanceOf(QErrors.Aborted);

        await expectReleased(conn);
      });

      it("fails the transaction when an error is thrown into it", async ({
        conn,
      }) => {
        const ds = new DuckdbDatasource({ connection: conn });
        await ds.queryOrThrow(sql`CREATE TABLE written (id INTEGER)`);
        const cross = new CrossQuery({ duckdb: ds });
        const reason = new Error("stop");
        let thrown: unknown;
        const { error } = await ds.transaction(async (tx) => {
          await tx.queryOrThrow(sql`INSERT INTO written VALUES (1)`);
          const stream = cross.stream(streamUsers(cross));
          await stream.next();
          try {
            await stream.throw?.(reason);
          } catch (error_) {
            thrown = error_;
          }
        });

        await expect(ds.queryOrThrow(sql`FROM written`)).resolves.toMatchObject(
          {
            data: [],
          }
        );
        expect(error?.code).toBe("TRANSACTION_FAILED");
        expect(thrown).toMatchObject({ code: "QUERY_FAILED", cause: reason });
      });

      it("doesn't count the time to load the sources", async ({ conn }) => {
        const cross = new CrossQuery({ duckdb: conn });
        const ds = createDatasources({
          users: async function* users() {
            await sleep(60);
            yield { id: 1, name: "a" };
          },
        });

        await expect(
          Array.fromAsync(
            cross.stream(streamUsers(cross, ds), { idleTimeoutMs: 20 })
          )
        ).resolves.toStrictEqual([{ id: 1 }]);
      });

      it("lets a slow consumer read all the rows in time", async ({ conn }) => {
        const cross = new CrossQuery({ duckdb: conn });
        const rows: unknown[] = [];
        // longer than the timeout in total, not between two reads
        for await (const row of cross.stream(streamUsers(cross), {
          idleTimeoutMs: 500,
        })) {
          rows.push(row);
          await sleep(300);
        }

        expect(rows).toHaveLength(2);
      });

      it("ends a transaction when aborted from outside of it", async ({
        conn,
      }) => {
        const dsDuck = new DuckdbDatasource({ connection: conn });
        const cross = new CrossQuery({ duckdb: dsDuck });
        const controller = new AbortController();
        const reading = Promise.withResolvers<undefined>();
        const abortFromOutside = async () => {
          await reading.promise;
          controller.abort(new Error("client left"));
        };
        const aborting = abortFromOutside();
        const start = Date.now();

        const { error } = await dsDuck.transaction(async () => {
          const stream = cross.stream(streamUsers(cross), {
            signal: controller.signal,
          });
          await stream.next();
          reading.resolve(undefined);
          await sleep(20);
          await stream.next();
        });
        const timeMs = Date.now() - start;
        await aborting;

        expect(error?.code).toBe("ROLLED_BACK");
        expect(error?.cause).toMatchObject({
          code: "ABORTED",
          cause: expect.objectContaining({ message: "client left" }),
        });
        // the tables are dropped in the transaction, not waiting for its end
        expect(timeMs).toBeLessThan(800);

        await expectConnectionUsable(conn);
      });

      it("never looks complete when closed during a read", async ({ conn }) => {
        const cross = new CrossQuery({ duckdb: conn });
        const stream = cross.stream(streamUsers(cross));
        await stream.next();

        const pending = stream.next();
        await cross.close();
        const read = async () => {
          await pending;
          return await stream.next();
        };

        await expect(read()).rejects.toMatchObject({ code: "ABORTED" });

        await expectConnectionUsable(conn);
      });

      it("closes without waiting for the sql callback", async ({ conn }) => {
        const cross = new CrossQuery({ duckdb: conn });
        const called = Promise.withResolvers<undefined>();
        const lookup = Promise.withResolvers<undefined>();
        const statement = cross.queryBuilder
          .with({ users: createSources(createDatasources()).users })
          // @ts-expect-error -- not typed, but awaited
          .sql(async ({ ref }) => {
            called.resolve(undefined);
            await lookup.promise;
            return sql<{ id: number }>`SELECT id FROM ${ref.users}`;
          });
        const first = cross.stream(statement).next();
        await called.promise;

        await cross.close();

        await expect(countMaterializedTables(conn)).resolves.toBe(0);

        lookup.resolve(undefined);

        await expect(first).rejects.toMatchObject({ code: "ABORTED" });
      });

      it("refuses an invalid idleTimeoutMs", async ({ conn }) => {
        const cross = new CrossQuery({ duckdb: conn });

        await expect(
          cross.stream(streamUsers(cross), { idleTimeoutMs: 0 }).next()
        ).rejects.toThrow("idleTimeoutMs must be a positive number");
        expect(
          () =>
            new CrossQuery({
              duckdb: conn,
              defaultOptions: { stream: { idleTimeoutMs: -1 } },
            })
        ).toThrow("idleTimeoutMs must be a positive number");
      });

      it.for(["connection", "manager"])(
        "refuses an idleTimeoutMs longer than the one of the %s",
        async (kind, { conn }) => {
          const createDuck = async (limits: { idleTimeoutMs?: number }) =>
            kind === "manager"
              ? new DuckdbDatasource({
                  connection: new DuckdbConnectionManager({
                    instance: conn.instance,
                    ...limits,
                  }),
                })
              : new DuckdbDatasource({
                  connection: await conn.instance.connect(),
                  ...limits,
                });
          const duckdb = await createDuck({});
          const elevenMinutes = 11 * 60_000;
          const cross = new CrossQuery({ duckdb });
          const defaultOptions = { stream: { idleTimeoutMs: elevenMinutes } };
          const message =
            "idleTimeoutMs (660000) can't be longer than the one of the DuckDB connection (600000)";

          expect(() => new CrossQuery({ duckdb, defaultOptions })).toThrow(
            message
          );
          await expect(
            cross
              .stream(streamUsers(cross), { idleTimeoutMs: elevenMinutes })
              .next()
          ).rejects.toThrow(message);
          await expect(
            cross.stream(streamUsers(cross), { idleTimeoutMs: Infinity }).next()
          ).rejects.toThrow("idleTimeoutMs (Infinity) can't be longer");
          // nothing was loaded
          await expect(countMaterializedTables(conn)).resolves.toBe(0);

          // as long is accepted
          const raised = new CrossQuery({
            duckdb: await createDuck({ idleTimeoutMs: elevenMinutes }),
            defaultOptions,
          });

          await expect(
            Array.fromAsync(raised.stream(streamUsers(raised)))
          ).resolves.not.toHaveLength(0);

          // shorter than the default one of the streams, which isn't refused
          const short = new CrossQuery({
            duckdb: await createDuck({ idleTimeoutMs: 5000 }),
          });

          await expect(
            Array.fromAsync(short.stream(streamUsers(short)))
          ).resolves.not.toHaveLength(0);
        }
      );

      it("doesn't compare idleTimeoutMs with a custom provider", async ({
        conn,
      }) => {
        const connection = {
          acquire: async () => {
            const own = await conn.instance.connect();
            return {
              connection: own,
              release: () => {
                own.closeSync();
              },
            };
          },
        };
        const cross = new CrossQuery({
          duckdb: new DuckdbDatasource({ connection }),
          defaultOptions: { stream: { idleTimeoutMs: 11 * 60_000 } },
        });

        await expect(
          Array.fromAsync(cross.stream(streamUsers(cross)))
        ).resolves.not.toHaveLength(0);
      });
    });

    it("throws QueryFailed when a source fails", async ({ conn }) => {
      const ds = createDatasources({
        // eslint-disable-next-line require-yield
        users: async function* users() {
          throw new Error("pg is down");
        },
      });
      const cross = new CrossQuery({ duckdb: conn });

      const error = await Array.fromAsync(
        cross.stream(streamUsers(cross, ds))
      ).catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.QueryFailed);
      expect((error as Error).message).toMatch(
        /Can't materialize source 'users'.*pg is down/
      );
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("throws Aborted with the reason when aborted", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const reason = new Error("stop");

      const error = await Array.fromAsync(
        cross.stream(streamUsers(cross), { signal: AbortSignal.abort(reason) })
      ).catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.Aborted);
      expect((error as Error).cause).toBe(reason);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("throws a foreign statement error while iterating", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const other = new CrossQuery({ duckdb: conn });

      await expect(
        Array.fromAsync(cross.stream(streamUsers(other)))
      ).rejects.toThrow(/another CrossQuery/);
    });
  });

  describe("withTables", () => {
    it("gives the tables, refs and dsDuck, then drops the tables", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const sources = createSources(createDatasources());
      let during = -1;

      const result = await cross.withTables(
        { sources },
        async ({ dsDuck, ref, tables, signal }) => {
          during = await countMaterializedTables(conn);

          expect(signal).toBeInstanceOf(AbortSignal);
          expect(tables.users.tableName).toMatch(/^_mat_users_/);
          expect(tables.orders.tableName).toMatch(/^_mat_orders_/);

          const users = await dsDuck.queryOrThrow(
            sql<{ id: number }>`SELECT id FROM ${ref.users} ORDER BY id`
          );
          const orders = await dsDuck.queryOrThrow(
            sql<{ user_id: number }>`SELECT user_id FROM ${ref.orders}`
          );
          return { users: users.data.length, orders: orders.data.length };
        }
      );

      expect(result).toStrictEqual({ users: 2, orders: 3 });
      expect(during).toBe(2);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("gives the signal to the callback", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const controller = new AbortController();

      const received = await cross.withTables(
        {
          sources: createSources(createDatasources()),
          signal: controller.signal,
          cache: { ttl: "30s" },
        },
        ({ signal }) => signal
      );

      expect(received).toBeInstanceOf(AbortSignal);
    });

    it("drops the tables when the callback throws", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });

      await expect(
        cross.withTables(
          { sources: createSources(createDatasources()) },
          () => {
            throw new Error("callback bug");
          }
        )
      ).rejects.toThrow("callback bug");

      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("throws QueryFailed when a source fails", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const run = vi.fn<() => void>();

      const error = await cross
        .withTables({ sources: createSources(failingOrders()) }, run)
        .catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.QueryFailed);
      expect((error as Error).message).toMatch(/mssql is down/);
      expect(run).not.toHaveBeenCalled();
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("throws Aborted when aborted", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const reason = new Error("stop");
      const run = vi.fn<() => void>();

      const error = await cross
        .withTables(
          {
            sources: createSources(createDatasources()),
            signal: AbortSignal.abort(reason),
          },
          run
        )
        .catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.Aborted);
      expect((error as Error).cause).toBe(reason);
      expect(run).not.toHaveBeenCalled();
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });
  });

  describe("statement", () => {
    it("is immutable: cache() returns a new statement", ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const statement = joinStatement(cross, createDatasources());

      const cached = statement.cache({ ttl: "30s" });

      expect(cached).not.toBe(statement);
      expect(Object.isFrozen(statement)).toBe(true);
      expect(getStatementInternals(statement)?.cache).toBeUndefined();
      expect(getStatementInternals(cached)?.cache).toStrictEqual({
        ttl: "30s",
      });
      expect(cached.sources).toBe(statement.sources);
    });

    it("is immutable: the builder cache() returns a new builder", ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const builder = cross.queryBuilder.with(
        createSources(createDatasources())
      );

      const cached = builder.cache({ ttl: "1m" });

      expect(cached).not.toBe(builder);
      expect(
        getStatementInternals(builder.sql(joinSql))?.cache
      ).toBeUndefined();
      expect(getStatementInternals(cached.sql(joinSql))?.cache).toStrictEqual({
        ttl: "1m",
      });
    });

    it("compiles the queries of the sources", ({ conn }) => {
      const ds = createDatasources();
      const cross = new CrossQuery({ duckdb: conn });
      const statement = cross.queryBuilder
        .with({
          users: kyselySource(ds.dsPg, {
            query: (qb) => qb.selectFrom("user").select(["id", "name"]),
            schema: z.strictObject({ id: z.int32(), name: z.string() }),
            cache: { namespace: "pg-main", ttl: "10m" },
          }),
          orders: createSources(ds).orders,
        })
        .sql(joinSql);

      const compiled = statement.compile();

      expect(compiled.sources.map((source) => source.alias)).toStrictEqual([
        "users",
        "orders",
      ]);

      const [users, orders] = compiled.sources;

      expect(users?.sql).toMatch(/select .*"id".*"name".* from "user"/i);
      expect(users?.parameters).toStrictEqual([]);
      expect(users?.sourceDatabase).toBe("kysely/pg");
      expect(users?.cache?.namespace).toBe("pg-main");
      expect(users?.cache?.key).toBeTypeOf("string");
      expect(orders?.sql).toMatch(/from "order"|from \[order\]/i);
      expect(orders?.sourceDatabase).toBe("kysely/mssql");
      expect(orders?.cache).toBeUndefined();
      // compiling runs nothing
      expect(ds.dsPg.stream).not.toHaveBeenCalled();
    });

    it("refuses a statement built by another CrossQuery", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const other = new CrossQuery({ duckdb: conn });
      const statement = joinStatement(other, createDatasources());

      const result = await cross.query(statement);

      expect(result.error?.code).toBe("QUERY_FAILED");
      expect(result.error?.message).toMatch(/another CrossQuery/);
      await expect(cross.queryOrThrow(statement)).rejects.toBeInstanceOf(
        QErrors.QueryFailed
      );
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("refuses an object that is not a statement", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });

      const result = await cross.query({} as never);

      expect(result.error?.code).toBe("QUERY_FAILED");
      expect(result.error?.message).toMatch(/Expected a statement/);
    });

    it("rejects an invalid ttl", ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const statement = joinStatement(cross, createDatasources());

      expect(() => statement.cache({ ttl: "bad" as never })).toThrow(
        /duration/i
      );
      expect(() =>
        cross.queryBuilder
          .with(createSources(createDatasources()))
          .cache({ ttl: "bad" as never })
      ).toThrow(/duration/i);
    });

    it("accepts the reserved keywords as aliases", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const { users } = createSources(createDatasources());

      const { data, error } = await cross.query(
        cross.queryBuilder.with({ order: users, LEFT: users, show: users }).sql(
          ({ ref }) => sql<{ n: number }>`
              SELECT count(*)::INTEGER AS n
              FROM ${ref.order} a JOIN ${ref.LEFT} b USING (id) JOIN ${ref.show} c USING (id)`
        )
      );

      expect(error).toBeUndefined();
      expect(data?.[0]?.n).toBeGreaterThan(0);
    });

    it("rejects invalid sources when run", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const { users } = createSources(createDatasources());
      const build = vi.fn<() => ReturnType<typeof sql.raw>>();

      const empty = await cross.query(
        cross.queryBuilder.with({}).sql(build as never)
      );

      expect(empty.error?.code).toBe("QUERY_FAILED");
      expect(empty.error?.message).toBe("At least one source is required");

      const invalid = await cross.query(
        cross.queryBuilder.with({ "bad alias": users }).sql(build as never)
      );

      expect(invalid.error?.message).toMatch(
        /Invalid source alias 'bad alias'/
      );
      expect(build).not.toHaveBeenCalled();

      const streamed = await Array.fromAsync(
        cross.stream(cross.queryBuilder.with({}).sql(build as never))
      ).catch((error_: unknown) => error_);

      expect(streamed).toBeInstanceOf(QErrors.QueryFailed);
    });
  });

  describe("DatasourceInterface", () => {
    it("is assignable to a DatasourceInterface", ({ conn }) => {
      const ds: DatasourceInterface = new CrossQuery({ duckdb: conn });

      expect(ds.query).toBeTypeOf("function");
      expect(ds.queryOrThrow).toBeTypeOf("function");
      expect(ds.queryOne).toBeTypeOf("function");
      expect(ds.queryOneOrThrow).toBeTypeOf("function");
      expect(ds.stream).toBeTypeOf("function");
    });

    it("gives the DuckDB connection", ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });

      expect(cross.getConnection()).toBe(conn);
    });
  });

  it("validates the constructor params", ({ conn }) => {
    expect(() => new CrossQuery({ duckdb: conn, concurrency: 0 })).toThrow(
      /concurrency/
    );
    expect(
      () =>
        new CrossQuery({
          duckdb: conn,
          storage: { database: "bad name" },
        })
    ).toThrow(/Invalid database name/);
    expect(
      () =>
        new CrossQuery({
          duckdb: conn,
          storage: { database: "scratch", schema: "order" },
        })
    ).toThrow("Invalid schema name 'order', it's a reserved keyword of DuckDB");
  });

  describe("exports with the QueryExporter", () => {
    const totals = ({ ref }: Refs) => sql`
      SELECT u.name, CAST(sum(o.total) AS INTEGER) AS total
      FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
      GROUP BY 1 ORDER BY 1`;
    const totalsStatement = (cross: CrossQuery, ds: Datasources) =>
      cross.queryBuilder.with(createSources(ds)).sql(totals);
    const abortingOrders = (controller: AbortController, reason: Error) =>
      createDatasources({
        orders: async function* orders() {
          yield { user_id: 1, total: 10 };
          controller.abort(reason);
          yield { user_id: 1, total: 5 };
        },
      });
    const createExporter = (conn: DuckDBConnection) =>
      new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });

    const withDirectory = async (fn: (directory: string) => Promise<void>) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), "cross-export-"));
      try {
        await fn(directory);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    };

    it("exports the join of the sources to a file", async ({ conn }) => {
      await withDirectory(async (directory) => {
        const file = path.join(directory, "totals.csv");
        const cross = new CrossQuery({ duckdb: conn });

        const exported = await createExporter(conn).toFile({
          source: totalsStatement(cross, createDatasources()),
          format: { type: "csv", header: true },
          // the exporter options are available
          selectColumns: { name: "Name", total: "Total" },
          file,
        });

        expect(exported.rowCount).toBe(2);
        await expect(readFile(file, "utf8")).resolves.toBe(
          "Name,Total\na,15\nb,7\n"
        );
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
      });
    });

    it("exports to a response", async ({ conn }) => {
      await withDirectory(async (directory) => {
        const cross = new CrossQuery({ duckdb: conn });

        const response = await createExporter(conn).toResponse({
          source: totalsStatement(cross, createDatasources()),
          format: { type: "csv", header: true },
          filename: "totals.csv",
          directory,
        });

        // the tables are dropped once the export is done
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
        expect(response.headers.get("content-disposition")).toContain(
          "totals.csv"
        );
        await expect(response.text()).resolves.toBe("name,total\na,15\nb,7\n");
      });
    });

    it("throws QueryFailed on a response when a source fails", async ({
      conn,
    }) => {
      await withDirectory(async (directory) => {
        const cross = new CrossQuery({ duckdb: conn });

        const error = await createExporter(conn)
          .toResponse({
            source: totalsStatement(cross, failingOrders()),
            format: { type: "csv" },
            directory,
          })
          .catch((error_: unknown) => error_);

        expect(error).toBeInstanceOf(QErrors.QueryFailed);
        expect((error as Error).message).toMatch(
          /Can't materialize source 'orders'.*mssql is down/
        );
        // no temporary file was created
        await expect(readdir(directory)).resolves.toStrictEqual([]);
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
      });
    });

    it("throws Aborted on a response when aborted while a source is streaming", async ({
      conn,
    }) => {
      await withDirectory(async (directory) => {
        const cross = new CrossQuery({ duckdb: conn });
        const controller = new AbortController();
        const reason = new Error("stop");

        const error = await createExporter(conn)
          .toResponse({
            source: totalsStatement(cross, abortingOrders(controller, reason)),
            format: { type: "csv" },
            directory,
            signal: controller.signal,
          })
          .catch((error_: unknown) => error_);

        expect(error).toBeInstanceOf(QErrors.Aborted);
        expect((error as Error).cause).toBe(reason);
        await expect(readdir(directory)).resolves.toStrictEqual([]);
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
      });
    });

    it("fails the response body and removes its file when aborted after the response", async ({
      conn,
    }) => {
      await withDirectory(async (directory) => {
        const cross = new CrossQuery({ duckdb: conn });
        const controller = new AbortController();
        const reason = new Error("client left");

        const response = await createExporter(conn).toResponse({
          source: totalsStatement(cross, createDatasources()),
          format: { type: "csv" },
          directory,
          signal: controller.signal,
        });

        await expect(countMaterializedTables(conn)).resolves.toBe(0);

        controller.abort(reason);

        await expect(response.text()).rejects.toBe(reason);

        await vi.waitFor(async () => {
          await expect(readdir(directory)).resolves.toStrictEqual([]);
        });
      });
    });

    it("throws QueryFailed when a source fails, without exporting", async ({
      conn,
    }) => {
      await withDirectory(async (directory) => {
        const file = path.join(directory, "totals.csv");
        const cross = new CrossQuery({ duckdb: conn });

        const error = await createExporter(conn)
          .toFile({
            source: totalsStatement(cross, failingOrders()),
            format: { type: "csv" },
            file,
          })
          .catch((error_: unknown) => error_);

        expect(error).toBeInstanceOf(QErrors.QueryFailed);
        expect((error as Error).message).toMatch(
          /Can't materialize source 'orders'.*mssql is down/
        );
        expect(existsSync(file)).toBe(false);
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
      });
    });

    it("throws Aborted when aborted while a source is streaming", async ({
      conn,
    }) => {
      await withDirectory(async (directory) => {
        const file = path.join(directory, "totals.csv");
        const cross = new CrossQuery({ duckdb: conn });
        const controller = new AbortController();
        const reason = new Error("stop");

        const error = await createExporter(conn)
          .toFile({
            source: totalsStatement(cross, abortingOrders(controller, reason)),
            format: { type: "csv" },
            file,
            signal: controller.signal,
          })
          .catch((error_: unknown) => error_);

        expect(error).toBeInstanceOf(QErrors.Aborted);
        expect((error as Error).cause).toBe(reason);
        expect(existsSync(file)).toBe(false);
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
      });
    });
  });

  describe("cleanup", () => {
    const rowCount = 100_000;
    const bigDatasources = () =>
      createDatasources({
        users: async function* users() {
          for (let id = 0; id < rowCount; id++) {
            yield { id, name: `user-${id}` };
          }
        },
        orders: async function* orders() {
          for (let id = 0; id < rowCount; id++) {
            yield { user_id: id, total: 1 };
          }
        },
      });

    const getTableMemoryBytes = async (conn: DuckDBConnection) => {
      const rows = await new DuckMemory(conn).getAll();
      return rows
        .filter(({ tag }) => tag === "IN_MEMORY_TABLE" || tag === "BASE_TABLE")
        .reduce((total, row) => total + row.memory_usage_bytes, 0n);
    };

    it("releases the memory of the dropped tables", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const run = async () => {
        let during = 0n;
        const result = await cross.withTables(
          { sources: createSources(bigDatasources()) },
          async ({ dsDuck, ref }) => {
            during = await getTableMemoryBytes(conn);
            return await dsDuck.queryOrThrow(joinSql({ ref }));
          }
        );

        expect(result.data.length).toBeGreaterThan(0);

        return during;
      };
      // warms up the allocators and the lazily created structures
      await run();
      const baseline = await getTableMemoryBytes(conn);

      const during = await run();

      expect(during).toBeGreaterThan(baseline);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
      await expect(getTableMemoryBytes(conn)).resolves.toBeLessThanOrEqual(
        baseline
      );
    });
  });

  describe("releases the tables when a call fails", () => {
    it("when the sql function throws, as an error result", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const statement = cross.queryBuilder
        .with(createSources(createDatasources()))
        .sql((): never => {
          throw new Error("callback bug");
        });

      const result = await cross.query(statement);

      // query() never throws
      expect(result.error?.code).toBe("QUERY_FAILED");
      expect(result.error?.message).toBe("callback bug");
      expect(result.meta.getSpans().map((span) => span.type)).toStrictEqual([
        "materialization",
        "materialization",
        "cross-query:cleanup",
      ]);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("reports ABORTED with the reason when the sql function throws after an abort", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const controller = new AbortController();
      const reason = new Error("stop it");
      const statement = cross.queryBuilder
        .with(createSources(createDatasources()))
        .sql((): never => {
          controller.abort(reason);
          throw new Error("interrupted");
        });

      const result = await cross.query(statement, {
        signal: controller.signal,
      });

      expect(result.error?.code).toBe("ABORTED");
      expect(result.error?.cause).toBe(reason);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("when a row doesn't match the schema, after another source is loaded", async ({
      conn,
    }) => {
      const ds = createDatasources({
        orders: async function* orders() {
          yield { user_id: 1, total: 10 };
          // not an int32
          yield { user_id: 2, total: "seven" } as unknown as {
            user_id: number;
            total: number;
          };
        },
      });
      // one at a time: users is fully loaded when orders fails halfway
      const cross = new CrossQuery({ duckdb: conn, concurrency: 1 });
      const build = vi.fn<typeof joinSql>(joinSql);
      const statement = cross.queryBuilder.with(createSources(ds)).sql(build);

      const result = await cross.query(statement);

      expect(result.error?.code).toBe("QUERY_FAILED");
      expect(build).not.toHaveBeenCalled();
      // neither the complete table nor the half loaded one remain
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
      expect(result.meta.getSpans().at(-1)?.type).toBe("cross-query:cleanup");
    });

    it("when a source fails halfway through a large load", async ({ conn }) => {
      const ds = createDatasources({
        users: async function* users() {
          for (let id = 0; id < 50_000; id++) {
            yield { id, name: `user-${id}` };
          }
          throw new Error("connection lost");
        },
      });
      const cross = new CrossQuery({ duckdb: conn });

      const result = await cross.query(joinStatement(cross, ds));

      expect(result.error?.message).toMatch(/connection lost/);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("when the DuckDB query is invalid, and releases the memory", async ({
      conn,
    }) => {
      const rowCount = 100_000;
      const bigDatasources = () =>
        createDatasources({
          users: async function* users() {
            for (let id = 0; id < rowCount; id++) {
              yield { id, name: `user-${id}` };
            }
          },
          orders: async function* orders() {
            for (let id = 0; id < rowCount; id++) {
              yield { user_id: id, total: 1 };
            }
          },
        });
      const tableBytes = async () => {
        const rows = await new DuckMemory(conn).getAll();
        return rows
          .filter(
            ({ tag }) => tag === "IN_MEMORY_TABLE" || tag === "BASE_TABLE"
          )
          .reduce((total, row) => total + row.memory_usage_bytes, 0n);
      };
      const cross = new CrossQuery({ duckdb: conn });
      const failingRun = async () =>
        await cross.query(missingTableStatement(cross, bigDatasources()));
      // warms up the allocators and the lazily created structures
      await failingRun();
      const baseline = await tableBytes();

      const result = await failingRun();

      expect(result.error?.code).toBe("QUERY_FAILED");
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
      await expect(tableBytes()).resolves.toBeLessThanOrEqual(baseline);
    });

    it("on every call of a series of failures, without leaking", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn, concurrency: 2 });

      for (let attempt = 0; attempt < 10; attempt++) {
        const failedSource = await cross.query(
          joinStatement(cross, failingOrders())
        );
        const failedQuery = await cross.query(
          missingTableStatement(cross, createDatasources())
        );

        expect(failedSource.error?.code).toBe("QUERY_FAILED");
        expect(failedQuery.error?.code).toBe("QUERY_FAILED");
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
      }
      // a success after the failures still works
      const result = await cross.query(
        joinStatement(cross, createDatasources())
      );

      expect(result.data).toStrictEqual([
        { name: "a", total: 15 },
        { name: "b", total: 7 },
      ]);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("when a stream fails while iterating", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const rows: unknown[] = [];
      // the cast fails for the second row
      const statement = cross.queryBuilder
        .with({ users: createSources(createDatasources()).users })
        .sql(
          ({ ref }) =>
            sql<{
              id: number;
            }>`SELECT CAST(CASE WHEN id = 2 THEN 'x' ELSE '1' END AS INTEGER) AS id FROM ${ref.users} ORDER BY id`
        );

      const iterate = async () => {
        for await (const row of cross.stream(statement)) {
          rows.push(row);
        }
      };

      await expect(iterate()).rejects.toBeInstanceOf(QErrors.QueryFailed);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);

      // the connection is usable again
      const reader = await conn.runAndReadAll("SELECT 1 AS x");

      expect(reader.getRowObjectsJS()).toStrictEqual([{ x: 1 }]);
    });

    it("when an export query is invalid, without exporting", async ({
      conn,
    }) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), "cross-fail-"));
      try {
        const file = path.join(directory, "totals.csv");
        const cross = new CrossQuery({ duckdb: conn });
        const exporter = new QueryExporter({
          datasource: new DuckdbDatasource({ connection: conn }),
        });

        const error = await exporter
          .toFile({
            source: missingTableStatement(cross, createDatasources()),
            format: { type: "csv" },
            file,
          })
          .catch((error_: unknown) => error_);

        expect(error).toBeInstanceOf(QErrors.QueryFailed);
        expect(existsSync(file)).toBe(false);
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  });

  describe("file storage", () => {
    it("detaches the file when close() runs while it is being attached", async ({
      conn,
    }) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), "cross-query-"));
      try {
        const file = path.join(directory, "scratch.duckdb");
        const cross = new CrossQuery({ duckdb: conn, storage: { file } });
        const attachedDatabases = async () => {
          const reader = await conn.runAndReadAll(
            "SELECT count(*) AS count FROM duckdb_databases() WHERE database_name LIKE 'cross-query\\_%' ESCAPE '\\'"
          );
          return Number(reader.getRowObjectsJS()[0]?.count);
        };

        // close() while the first call is still attaching the file
        const running = cross.query(joinStatement(cross, createDatasources()));
        await cross.close();
        await running;

        await expect(attachedDatabases()).resolves.toBe(0);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });

    it("materializes in an attached file and detaches on close", async ({
      conn,
    }) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), "cross-query-"));
      try {
        const ds = createDatasources();
        const file = path.join(directory, "scratch.duckdb");
        const cross = new CrossQuery({
          duckdb: conn,
          storage: { file },
        });
        let database: string | undefined;
        const statement = cross.queryBuilder
          .with(createSources(ds))
          .sql(({ ref, tables }) => {
            database = tables.users.databaseName;
            return joinSql({ ref });
          });

        const result = await cross.query(statement);

        expect(result.error).toBeUndefined();
        expect(result.data).toHaveLength(2);
        // the file is attached by the first run only
        expect(result.meta.getSpans()[0]?.type).toBe("cross-query:attach");

        const second = await cross.query(joinStatement(cross, ds));

        expect(second.meta.getSpansByType("cross-query:attach")).toHaveLength(
          0
        );
        expect(database).toMatch(/^crossquery_[a-z]{8}$/);

        const attached = async () => {
          const reader = await conn.runAndReadAll(
            `SELECT count(*) AS count FROM duckdb_databases() WHERE database_name = '${database}'`
          );
          return reader.getRowObjectsJS()[0]?.count;
        };

        expect(Number(await attached())).toBe(1);

        await cross.close();

        expect(Number(await attached())).toBe(0);

        // close is idempotent
        await cross.close();

        // the file is kept (close only detaches it), without wal nor table:
        // read by another instance, so what is read has really been persisted
        expect(existsSync(`${file}.wal`)).toBe(false);

        const instance = await DuckDBInstance.create(file, {
          access_mode: "READ_ONLY",
        });
        try {
          const fileConn = await instance.connect();
          const reader = await fileConn.runAndReadAll(
            "SELECT count(*) AS count FROM duckdb_tables()"
          );

          expect(Number(reader.getRowObjectsJS()[0]?.count)).toBe(0);
        } finally {
          instance.closeSync();
        }
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  });
});

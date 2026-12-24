import { getEventListeners } from "node:events";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { type DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import type { DatasourceInterface } from "@flowblade/core";
import { QErrors } from "@flowblade/core";
import {
  DuckdbAcquireTimeoutError,
  DuckdbDatasource,
  DuckdbIdleTimeoutError,
  type DuckdbPriority,
  getConnectionLifecycle,
} from "@flowblade/source-duckdb";
import {
  DuckdbConnectionManager,
  DuckdbManagerClosedError,
  DuckdbQueueFullError,
} from "@flowblade/source-duckdb/connection-manager";
import { sql } from "@flowblade/sql-tag";
import type { Kysely } from "kysely";
import { describe, expect, vi } from "vitest";
import * as z from "zod";

import { createDummyKyselyDb } from "#tests/utils/create-dummy-kysely-db.ts";
import { createDuckTestIsolated } from "#tests/utils/duck-test.ts";

import { QueryExporter } from "../export/query-exporter.ts";
import { KyselyQueryWithZodSchema } from "../integrations/kysely/kysely-query-with-zod-schema.ts";
import { CrossQuery } from "./cross-query.ts";
import { kyselySource } from "./kysely-source.ts";
import type { CrossQueryParams } from "./types.ts";

type PgDB = { user: { id: number; name: string } };

type ManagerParams = Partial<
  ConstructorParameters<typeof DuckdbConnectionManager>[0]
>;

const createSourceDatasource = (
  rows: () => AsyncGenerator = async function* users() {
    yield { id: 1, name: "a" };
    // let the other calls run meanwhile
    await sleep(2);
    yield { id: 2, name: "b" };
  }
) =>
  ({
    queryBuilder: createDummyKyselyDb<PgDB>("postgresql"),
    stream: vi.fn<typeof rows>(rows),
  }) as unknown as DatasourceInterface & {
    queryBuilder: Kysely<PgDB>;
    stream: ReturnType<typeof vi.fn>;
  };

type SourceDatasource = ReturnType<typeof createSourceDatasource>;

const usersSource = (
  datasource: SourceDatasource = createSourceDatasource(),
  cache?: { namespace: string; ttl: number | `${number}s` }
) =>
  kyselySource(datasource, {
    query: (qb) => qb.selectFrom("user").select(["id", "name"]),
    schema: z.strictObject({ id: z.int32(), name: z.string() }),
    ...(cache === undefined ? {} : { cache }),
  });

const cached = (datasource?: SourceDatasource) =>
  usersSource(datasource, { namespace: "pg", ttl: "60s" });

/** Its second row comes when it's opened, whatever its signal. */
const createGatedDatasource = () => {
  const started = Promise.withResolvers<undefined>();
  const gate = Promise.withResolvers<undefined>();
  const datasource = createSourceDatasource(async function* gated() {
    yield { id: 1, name: "a" };
    started.resolve(undefined);
    await gate.promise;
    yield { id: 2, name: "b" };
  });
  return {
    datasource,
    started: started.promise,
    open: () => gate.resolve(undefined),
  };
};

const statementOf = (cross: CrossQuery, source = usersSource()) =>
  cross.queryBuilder
    .with({ users: source })
    .sql(
      ({ ref }) => sql<{ id: number }>`SELECT id FROM ${ref.users} ORDER BY id`
    );

const countTables = async (conn: DuckDBConnection, prefix = "") => {
  const reader = await conn.runAndReadAll(
    `SELECT count(*)::INTEGER AS count FROM duckdb_tables() WHERE starts_with(table_name, '${prefix}')`
  );
  return Number(reader.getRowObjectsJS()[0]?.count);
};

const countAttached = async (conn: DuckDBConnection) => {
  const reader = await conn.runAndReadAll(
    "SELECT count(*)::INTEGER AS count FROM duckdb_databases() WHERE starts_with(database_name, 'crossquery')"
  );
  return Number(reader.getRowObjectsJS()[0]?.count);
};

const it = createDuckTestIsolated()
  // oxlint-disable-next-line no-empty-pattern -- vitest fixtures must destructure their first argument
  .extend("directory", async ({}, { onCleanup }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "crossquery-"));
    onCleanup(async () => {
      await rm(directory, { recursive: true, force: true });
    });
    return directory;
  })
  .extend("setup", async ({ conn }, { onCleanup }) => {
    const opened: { manager: DuckdbConnectionManager; cross: CrossQuery }[] =
      [];
    onCleanup(async () => {
      for (const { manager, cross } of opened) {
        // a call that never ends fails its test, it doesn't block the others
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await Promise.race([cross.close(), sleep(2000)]);
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await manager.close({ gracePeriodMs: 0 });
      }
    });
    return (
      params: ManagerParams = {},
      crossParams?: Omit<CrossQueryParams, "duckdb">,
      priority?: DuckdbPriority
    ) => {
      const manager = new DuckdbConnectionManager({
        instance: conn.instance,
        // a deadlock fails the test
        acquireTimeoutMs: 3000,
        ...params,
      });
      const ds = new DuckdbDatasource({
        connection: manager,
        ...(priority === undefined ? {} : { priority }),
      });
      const cross = new CrossQuery({ duckdb: ds, ...crossParams });
      opened.push({ manager, cross });
      /** Nothing left: the connections are free, and the tables dropped. */
      const expectClean = async (): Promise<void> => {
        await vi.waitFor(async () => {
          expect(manager.getStats()).toMatchObject({
            active: 0,
            waiting: 0,
            loading: 0,
          });
          await expect(countTables(conn, "_mat_")).resolves.toBe(0);
        });
      };
      /** Hold all the connections, until the returned function is called. */
      const holdAll = async () => {
        const { maxConnections } = manager.getStats();
        const leases = await Promise.all(
          Array.from(
            { length: maxConnections },
            async () => await manager.acquire()
          )
        );
        return () => {
          for (const lease of leases) {
            lease.release();
          }
        };
      };
      return { manager, ds, cross, expectClean, holdAll };
    };
  });

const ids = [{ id: 1 }, { id: 2 }];

describe("CrossQuery built on a DuckdbConnectionManager", () => {
  type Context = {
    cross: CrossQuery;
    ds: DuckdbDatasource;
    directory: string;
  };
  type CallOptions = {
    signal?: AbortSignal;
    priority?: DuckdbPriority;
    source?: ReturnType<typeof usersSource>;
  };
  /** Each way to run the sources, returning the rows of the query. */
  const calls = {
    query: async (
      { cross }: Context,
      { source, ...options }: CallOptions = {}
    ) => {
      const { data } = await cross.queryOrThrow(
        statementOf(cross, source),
        options
      );
      return data;
    },
    stream: async (
      { cross }: Context,
      { source, ...options }: CallOptions = {}
    ) =>
      await Array.fromAsync(cross.stream(statementOf(cross, source), options)),
    withTables: async (
      { cross, ds }: Context,
      { source = usersSource(), ...options }: CallOptions = {}
    ) =>
      await cross.withTables(
        { sources: { users: source }, ...options },
        async ({ ref }) => {
          // the datasource of the manager, not the one of the callback
          const { data } = await ds.queryOrThrow(
            sql<{ id: number }>`SELECT id FROM ${ref.users} ORDER BY id`
          );
          return data;
        }
      ),
    toFile: async (
      { cross, ds, directory }: Context,
      { source, ...options }: CallOptions = {}
    ) => {
      const file = path.join(directory, `${crypto.randomUUID()}.csv`);
      await new QueryExporter({ datasource: ds }).toFile({
        source: statementOf(cross, source),
        format: { type: "csv", header: false },
        file,
        ...options,
      });
      const content = await readFile(file, "utf8");
      return content
        .trim()
        .split("\n")
        .map((line) => {
          return { id: Number(line) };
        });
    },
    toResponse: async (
      { cross, ds, directory }: Context,
      { source, ...options }: CallOptions = {}
    ) => {
      // never read
      const response = await new QueryExporter({ datasource: ds }).toResponse({
        source: statementOf(cross, source),
        format: { type: "csv", header: false },
        directory,
        idleTimeoutMs: 200,
        ...options,
      });
      return Number(response.headers.get("content-length")) === 4 ? ids : [];
    },
  };
  type CallName = keyof typeof calls;
  const callNames = Object.keys(calls) as CallName[];

  describe("holds one connection per call", () => {
    it.for(
      callNames.flatMap((name) => [1, 2].map((max) => [name, max] as const))
    )(
      "%s, with more calls than connections (%s)",
      async ([name, maxConnections], { conn, directory, setup }) => {
        const { manager, ds, cross, expectClean } = setup(
          { maxConnections },
          { concurrency: 2 }
        );
        const acquire = vi.spyOn(manager, "acquire");
        const connect = vi.spyOn(conn.instance, "connect");

        const results = await Promise.all(
          Array.from(
            { length: 6 },
            async () => await calls[name]({ cross, ds, directory })
          )
        );

        expect(results).toStrictEqual(results.map(() => ids));
        // the loads, the query and the drops of a call share its connection
        expect(acquire).toHaveBeenCalledTimes(6);
        expect(connect).toHaveBeenCalledTimes(6);
        expect(manager.getStats().active).toBe(0);
        await expect(countTables(conn)).resolves.toBe(0);

        await expectClean();
      }
    );

    it("for the sources loaded at the same time", async ({ setup }) => {
      const { manager, cross, expectClean } = setup(
        { maxConnections: 1 },
        { concurrency: 3 }
      );
      const statement = cross.queryBuilder
        .with({ a: usersSource(), b: usersSource(), c: usersSource() })
        .sql(
          ({ ref }) =>
            sql<{
              id: number;
            }>`SELECT id FROM ${ref.a} JOIN ${ref.b} USING (id) JOIN ${ref.c} USING (id) ORDER BY id`
        );
      const results = await Promise.all([
        cross.query(statement),
        cross.query(statement),
      ]);

      expect(results.map(({ data }) => data)).toStrictEqual([ids, ids]);
      expect(manager.getStats().active).toBe(0);

      await expectClean();
    });

    it("also for what its callback runs", async ({ directory, setup }) => {
      const { manager, ds, cross, expectClean } = setup({ maxConnections: 1 });
      const acquire = vi.spyOn(manager, "acquire");
      const nested = await cross.withTables(
        { sources: { users: usersSource() } },
        async ({ dsDuck, ref }) => {
          const count = sql<{
            total: number;
          }>`SELECT count(*)::INTEGER AS total FROM ${ref.users}`;
          const transaction = await ds.transaction(
            async (tx) => await tx.queryOrThrow(count)
          );
          const bound = await dsDuck.queryOrThrow(count);
          return {
            bound: bound.data,
            transaction: transaction.data?.data,
            query: await calls.query({ cross, ds, directory }),
            stream: await calls.stream({ cross, ds, directory }),
            withTables: await calls.withTables({ cross, ds, directory }),
            toFile: await calls.toFile({ cross, ds, directory }),
          };
        }
      );

      expect(nested).toStrictEqual({
        bound: [{ total: 2 }],
        transaction: [{ total: 2 }],
        query: ids,
        stream: ids,
        withTables: ids,
        toFile: ids,
      });
      expect(acquire).toHaveBeenCalledOnce();

      await expectClean();
    });

    it("uses the connection of the transaction it's called in", async ({
      directory,
      setup,
    }) => {
      const { manager, ds, cross, expectClean } = setup({ maxConnections: 1 });
      const acquire = vi.spyOn(manager, "acquire");
      const { data, error } = await ds.transaction(async () => {
        return {
          query: await calls.query({ cross, ds, directory }),
          stream: await calls.stream({ cross, ds, directory }),
        };
      });

      expect(error).toBeUndefined();
      expect(data).toStrictEqual({ query: ids, stream: ids });
      expect(acquire).toHaveBeenCalledOnce();

      await expectClean();
    });

    it("exports a Kysely source", async ({ directory, setup }) => {
      const { manager, ds, expectClean } = setup({ maxConnections: 1 });
      const { queryBuilder } = createSourceDatasource();
      const source = new KyselyQueryWithZodSchema({
        query: queryBuilder.selectFrom("user").select(["id"]),
        schema: z.strictObject({ id: z.int32() }),
      });
      const query = source.getQuery();
      source.getQuery = (() => {
        return {
          // the dummy driver returns no rows
          stream: async function* rows() {
            yield* ids;
          },
          compile: () => query.compile(),
        };
      }) as unknown as typeof source.getQuery;
      const exporter = new QueryExporter({ datasource: ds });
      const acquire = vi.spyOn(manager, "acquire");
      const files = await Promise.all(
        [1, 2, 3].map(
          async (index) =>
            await exporter.toFile({
              source,
              format: { type: "csv", header: false },
              file: path.join(directory, `${index}.csv`),
              priority: "high",
            })
        )
      );

      expect(files.map(({ rowCount }) => rowCount)).toStrictEqual([2, 2, 2]);
      expect(acquire).toHaveBeenCalledTimes(3);
      expect(acquire).toHaveBeenLastCalledWith(
        expect.objectContaining({ priority: "high" })
      );

      await expectClean();
    });

    it("exports a query with its priority", async ({ directory, setup }) => {
      const { manager, ds, expectClean } = setup();
      const acquire = vi.spyOn(manager, "acquire");
      await new QueryExporter({ datasource: ds }).toFile({
        sql: sql`SELECT 1 AS one`,
        format: { type: "csv", header: false },
        file: path.join(directory, "query.csv"),
        priority: "high",
      });

      expect(acquire).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ priority: "high" })
      );

      await expectClean();
    });

    it("has no connection to give outside of a callback", async ({ setup }) => {
      const { ds, cross } = setup();

      expect(() => cross.getConnection()).toThrow("ds.withConnection()");

      await expect(
        ds.withConnection(
          async (held) => cross.getConnection() === held.getConnection()
        )
      ).resolves.toBe(true);
    });
  });

  describe("waits for a connection", () => {
    it.for(callNames)(
      "in order of priority (%s)",
      async (name, { directory, setup }) => {
        const { manager, ds, cross, holdAll } = setup(
          { maxConnections: 1 },
          undefined,
          "low"
        );
        const release = await holdAll();
        const order: string[] = [];
        const run = async (priority?: DuckdbPriority) => {
          await calls[name](
            { cross, ds, directory },
            priority === undefined ? {} : { priority }
          );
          order.push(priority ?? "default");
        };
        // the one of the datasource, "low", by default
        const running = [run(), run("normal"), run("high")];
        // their sources are loaded
        await vi.waitFor(() => {
          expect(manager.getStats()).toMatchObject({ waiting: 3, loading: 0 });
        });
        release();
        await Promise.all(running);

        expect(order).toStrictEqual(["high", "normal", "default"]);
      }
    );

    it("reports the wait in the meta", async ({ conn, setup }) => {
      const { manager, cross, holdAll } = setup({ maxConnections: 1 });
      const release = await holdAll();
      const query = cross.query(statementOf(cross));
      // once its sources are loaded
      await vi.waitFor(() => {
        expect(manager.getStats().waiting).toBe(1);
      });
      await sleep(30);
      release();
      const { meta } = await query;

      expect(meta.getSpans().map((span) => span.type)).toStrictEqual([
        "cross-query:acquire",
        "materialization",
        "cross-query:acquire",
        "sql",
        "cross-query:cleanup",
      ]);
      expect(
        meta.getSpansByType("cross-query:acquire")[1]?.timeMs
      ).toBeGreaterThanOrEqual(25);

      // nothing to wait for
      const single = new CrossQuery({ duckdb: conn });
      const result = await single.query(statementOf(single));

      expect(result.meta.getSpansByType("cross-query:acquire")).toHaveLength(0);
    });

    it.for(callNames)(
      "until it's aborted (%s)",
      async (name, { conn, directory, setup }) => {
        const { manager, ds, cross, expectClean, holdAll } = setup({
          // not what ends the wait
          acquireTimeoutMs: 60_000,
        });
        const release = await holdAll();
        const controller = new AbortController();
        const call = calls[name](
          { cross, ds, directory },
          { signal: controller.signal }
        );
        const outcome = Promise.allSettled([call]);
        await vi.waitFor(() => {
          expect(manager.getStats().waiting).toBe(1);
        });
        controller.abort(new Error("gone"));

        await expect(outcome).resolves.toMatchObject([
          { reason: { name: "QAbortedError", cause: { message: "gone" } } },
        ]);
        expect(manager.getStats()).toMatchObject({ waiting: 0, loading: 0 });
        // doesn't wait for a connection
        await expect(countTables(conn)).resolves.toBe(0);

        release();
        await expectClean();
      }
    );

    it("until its timeout", async ({ setup }) => {
      const { cross, expectClean, holdAll } = setup({
        acquireTimeoutMs: 60_000,
      });
      const release = await holdAll();
      const { error, meta } = await cross.query(statementOf(cross), {
        // enough to load the source
        timeout: 400,
      });

      expect(error).toMatchObject({
        code: "ABORTED",
        cause: { name: "TimeoutError" },
      });
      expect(meta.getSpans().map((span) => span.type)).toStrictEqual([
        "cross-query:acquire",
        "materialization",
        "cross-query:acquire",
        "cross-query:cleanup",
      ]);

      release();
      await expectClean();
    });

    it("until the manager gives up", async ({ directory, setup }) => {
      const { ds, cross, expectClean, holdAll } = setup({
        acquireTimeoutMs: 20,
      });
      const release = await holdAll();
      const { error } = await cross.query(statementOf(cross));

      expect(error?.code).toBe("QUERY_FAILED");
      expect(error?.cause).toBeInstanceOf(DuckdbAcquireTimeoutError);

      for (const name of ["stream", "withTables", "toFile"] as const) {
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        const [outcome] = await Promise.allSettled([
          calls[name]({ cross, ds, directory }),
        ]);

        expect(outcome).toMatchObject({
          reason: expect.any(QErrors.QueryFailed),
        });
        expect((outcome as PromiseRejectedResult).reason.cause).toBeInstanceOf(
          DuckdbAcquireTimeoutError
        );
      }
      release();
      await expectClean();
    });

    it("returns an error when the queue is full, or the manager closed", async ({
      setup,
    }) => {
      const { manager, cross, holdAll } = setup({ maxQueueSize: 0 });
      const release = await holdAll();
      const full = await cross.query(statementOf(cross));

      expect(full.error?.code).toBe("QUERY_FAILED");
      expect(full.error?.cause).toBeInstanceOf(DuckdbQueueFullError);

      release();
      await manager.close();
      const closed = await cross.query(statementOf(cross));

      expect(closed.error?.code).toBe("QUERY_FAILED");
      expect(closed.error?.cause).toBeInstanceOf(DuckdbManagerClosedError);
    });

    it("until close(), which doesn't wait for the connections", async ({
      setup,
    }) => {
      const { manager, cross, holdAll } = setup({ maxConnections: 1 });
      const release = await holdAll();
      const queries = [1, 2, 3].map(
        async () => await cross.query(statementOf(cross))
      );
      await vi.waitFor(() => {
        expect(manager.getStats().waiting).toBe(3);
      });
      await cross.close();

      // still held by the test
      expect(manager.getStats()).toMatchObject({ active: 1, waiting: 0 });

      const results = await Promise.all(queries);

      expect(results.map(({ error }) => error?.message)).toStrictEqual(
        results.map(() => "CrossQuery closed")
      );

      release();
    });
  });

  describe("loads its sources before taking one of the maxConnections", () => {
    it.for(callNames)(
      "all the calls at the same time (%s)",
      async (name, { directory, setup }) => {
        const { manager, ds, cross, expectClean } = setup({
          maxConnections: 1,
        });
        const gate = Promise.withResolvers<undefined>();
        let started = 0;
        const datasource = createSourceDatasource(async function* users() {
          started++;
          if (started === 5) {
            gate.resolve(undefined);
          }
          // never, when they wait for each other
          await gate.promise;
          yield { id: 1, name: "a" };
          yield { id: 2, name: "b" };
        });
        const results = await Promise.all(
          Array.from(
            { length: 5 },
            async () =>
              await calls[name](
                { cross, ds, directory },
                { source: usersSource(datasource) }
              )
          )
        );

        expect(results).toStrictEqual(results.map(() => ids));
        expect(manager.getStats().maxConnections).toBe(1);

        await expectClean();
      }
    );

    it("up to maxLoadingConnections calls", async ({ conn, setup }) => {
      const { manager, cross, expectClean, holdAll } = setup({
        maxConnections: 1,
        maxLoadingConnections: 2,
      });
      const release = await holdAll();
      const datasource = createSourceDatasource();
      const queries = Array.from(
        { length: 5 },
        async () =>
          await cross.query(statementOf(cross, usersSource(datasource)))
      );
      await vi.waitFor(() => {
        // 2 waiting for their turn, 3 to load
        expect(manager.getStats()).toMatchObject({ waiting: 5, loading: 0 });
      });

      // the tables of the calls waiting for a connection are limited too
      expect(datasource.stream).toHaveBeenCalledTimes(2);
      await expect(countTables(conn, "_mat_")).resolves.toBe(2);

      release();
      const results = await Promise.all(queries);

      expect(results.map(({ data }) => data)).toStrictEqual(
        results.map(() => ids)
      );

      await expectClean();
    });

    it("with sources slower than acquireTimeoutMs", async ({ setup }) => {
      const { cross, expectClean } = setup({
        maxConnections: 1,
        acquireTimeoutMs: 500,
      });
      const datasource = createSourceDatasource(async function* users() {
        await sleep(600);
        yield { id: 1, name: "a" };
      });
      const results = await Promise.all(
        Array.from(
          { length: 4 },
          async () =>
            await cross.query(statementOf(cross, usersSource(datasource)))
        )
      );

      expect(results.map(({ error }) => error)).toStrictEqual(
        results.map(() => undefined)
      );

      await expectClean();
    });

    it("on the connection of its query", async ({ setup }) => {
      let opened = 0;
      const { cross, expectClean } = setup({
        maxConnections: 1,
        onConnect: async (connection) => {
          opened++;
          const id = opened;
          await connection.run(`SET VARIABLE opened = ${id}`);
          await connection.run(`CREATE SCHEMA own_${id}`);
          await connection.run(`USE own_${id}`);
        },
      });
      const run = async () =>
        await cross.withTables(
          { sources: { users: usersSource() } },
          async ({ dsDuck, tables }) => {
            const { data } = await dsDuck.queryOneOrThrow(
              sql<{ opened: number }>`SELECT getvariable('opened') AS opened`
            );
            return tables.users.getFullName().includes(`own_${data.opened}`);
          }
        );

      await expect(Promise.all([run(), run(), run()])).resolves.toStrictEqual([
        true,
        true,
        true,
      ]);
      expect(opened).toBe(3);

      await expectClean();
    });

    it("not in withConnection(), which has its connection", async ({
      setup,
    }) => {
      const { manager, ds, cross, expectClean } = setup({ maxConnections: 1 });
      const { datasource, started, open } = createGatedDatasource();
      const call = ds.withConnection(
        async () =>
          await cross.query(statementOf(cross, usersSource(datasource)))
      );
      await started;

      expect(manager.getStats()).toMatchObject({ active: 1, loading: 0 });

      open();

      await expect(call).resolves.toMatchObject({ data: ids });

      await expectClean();
    });

    it("then runs its query, also when the manager closes meanwhile", async ({
      setup,
    }) => {
      const { manager, cross, expectClean } = setup({ maxConnections: 1 });
      const { datasource, started, open } = createGatedDatasource();
      const query = cross.query(statementOf(cross, usersSource(datasource)));
      await started;
      const closing = manager.close();
      await sleep(10);
      open();

      await expect(query).resolves.toMatchObject({ data: ids });

      await closing;
      await expectClean();
    });
  });

  describe("gives the connection back", () => {
    it.for(["signal", "timeout"] as const)(
      "when a load is aborted (%s)",
      async (kind, { setup }) => {
        const { cross, expectClean } = setup({ maxConnections: 1 });
        const { datasource, started } = createGatedDatasource();
        const controller = new AbortController();
        const query = cross.query(
          statementOf(cross, usersSource(datasource)),
          kind === "signal" ? { signal: controller.signal } : { timeout: 100 }
        );
        await started;
        controller.abort(new Error("gone"));
        const { error } = await query;

        expect(error?.code).toBe("ABORTED");

        // the source never ends
        await expectClean();
      }
    );

    it("when the run can't start on it", async ({ setup }) => {
      const { ds, cross, expectClean } = setup({ maxConnections: 1 });
      vi.spyOn(ds, "hasOwnConnection").mockImplementationOnce(() => {
        throw new Error("can't start");
      });
      const { error } = await cross.query(statementOf(cross));

      expect(error?.message).toContain("can't start");

      await expectClean();

      await expect(
        calls.query({ cross, ds, directory: "" })
      ).resolves.toStrictEqual(ids);
    });

    it("without keeping a listener per call in a long callback", async ({
      setup,
    }) => {
      const { ds, cross } = setup({ maxConnections: 1 });
      const counts = await ds.withConnection(async (held) => {
        const { closeSignal } = getConnectionLifecycle(held.getConnection());
        const count = () =>
          closeSignal === undefined
            ? undefined
            : getEventListeners(closeSignal, "abort").length;
        await cross.queryOrThrow(statementOf(cross));
        const before = count();
        for (let i = 0; i < 3; i++) {
          // oxlint-disable-next-line no-await-in-loop -- one after the other
          await cross.queryOrThrow(statementOf(cross));
        }
        return { before, after: count() };
      });

      expect(counts.before).toBeTypeOf("number");
      expect(counts.after).toBe(counts.before);
    });

    it("when a source, the sql callback or the query fails", async ({
      setup,
    }) => {
      const { manager, cross, expectClean } = setup({ maxConnections: 1 });
      const failing = createSourceDatasource(async function* failing() {
        yield { id: 1, name: "a" };
        throw new Error("pg is down");
      });
      const results = [
        await cross.query(statementOf(cross, usersSource(failing))),
        await cross.query(
          cross.queryBuilder.with({ users: usersSource() }).sql(() => {
            throw new Error("callback");
          })
        ),
        await cross.query(
          cross.queryBuilder
            .with({ users: usersSource() })
            .sql(() => sql`SELECT * FROM missing_table`)
        ),
        await cross.query(cross.queryBuilder.with({}).sql(() => sql`SELECT 1`)),
      ];

      expect(results.map(({ error }) => error?.code)).toStrictEqual(
        results.map(() => "QUERY_FAILED")
      );
      expect(manager.getStats().active).toBe(0);

      await expectClean();
    });

    it("when a stream ends, breaks or fails", async ({ setup }) => {
      const { manager, cross, expectClean } = setup({ maxConnections: 1 });
      for await (const row of cross.stream(statementOf(cross))) {
        expect(manager.getStats().active).toBe(1);
        expect(row.id).toBe(1);

        break;
      }

      expect(manager.getStats().active).toBe(0);

      await expect(async () => {
        for await (const row of cross.stream(statementOf(cross))) {
          throw new Error(`row ${row.id}`);
        }
      }).rejects.toThrow("row 1");

      expect(manager.getStats().active).toBe(0);

      const broken = cross.queryBuilder
        .with({ users: usersSource() })
        .sql(() => sql`SELECT * FROM missing_table`);

      await expect(cross.stream(broken).next()).rejects.toThrow(
        "missing_table"
      );

      expect(manager.getStats().active).toBe(0);

      const failing = createSourceDatasource(async function* failing() {
        yield { id: 1, name: "a" };
        throw new Error("pg is down");
      });

      await expect(
        cross.stream(statementOf(cross, usersSource(failing))).next()
      ).rejects.toBeInstanceOf(QErrors.QueryFailed);

      expect(manager.getStats().active).toBe(0);

      await expectClean();
    });

    it.for(["idleTimeoutMs", "timeout", "signal", "close()", "manager"])(
      "when a stream is left unread (%s)",
      async (kind, { conn, setup }) => {
        const { manager, cross, expectClean } = setup({ maxConnections: 1 });
        const controller = new AbortController();
        const stream = cross.stream(statementOf(cross), {
          signal: controller.signal,
          ...(kind === "idleTimeoutMs" ? { idleTimeoutMs: 40 } : {}),
          ...(kind === "timeout" ? { timeout: 250 } : {}),
        });

        await expect(stream.next()).resolves.toMatchObject({
          value: { id: 1 },
        });
        await expect(countTables(conn, "_mat_")).resolves.toBe(1);
        expect(manager.getStats().active).toBe(1);

        if (kind === "signal") {
          controller.abort();
        } else if (kind === "close()") {
          await cross.close();
        } else if (kind === "manager") {
          await manager.close({ gracePeriodMs: 0 });
        }
        await expectClean();

        await expect(stream.next()).rejects.toBeInstanceOf(QErrors.Aborted);
      }
    );

    it.for(["close()", "manager", "held by withConnection()", "idleTimeoutMs"])(
      "when a callback never ends (%s)",
      async (kind, { conn, setup }) => {
        const { manager, ds, cross, expectClean } = setup({
          maxConnections: 1,
          ...(kind === "idleTimeoutMs" ? { idleTimeoutMs: 100 } : {}),
        });
        const called = Promise.withResolvers<AbortSignal | undefined>();
        const stuck = Promise.withResolvers<undefined>();
        const run = async () => {
          await cross.withTables(
            { sources: { users: usersSource() } },
            async ({ signal }) => {
              called.resolve(signal);
              await stuck.promise;
            }
          );
        };
        const running = Promise.allSettled([
          kind.startsWith("held") ? ds.withConnection(run) : run(),
        ]);
        const signal = await called.promise;

        await expect(countTables(conn, "_mat_")).resolves.toBe(1);

        if (kind === "close()") {
          await cross.close();
        } else if (kind !== "idleTimeoutMs") {
          await manager.close({ gracePeriodMs: 0 });
        }
        await expectClean();

        expect(signal?.aborted).toBe(true);

        if (kind === "idleTimeoutMs") {
          expect(signal?.reason).toBeInstanceOf(DuckdbIdleTimeoutError);
        }
        stuck.resolve(undefined);
        await running;
      }
    );

    it.for(callNames)(
      "when the manager closes during a load (%s)",
      async (name, { directory, setup }) => {
        const { manager, ds, cross, expectClean } = setup();
        const { datasource, started } = createGatedDatasource();
        const outcome = Promise.allSettled([
          calls[name](
            { cross, ds, directory },
            { source: usersSource(datasource) }
          ),
        ]);
        await started;
        await manager.close({ gracePeriodMs: 0 });

        await expect(outcome).resolves.toMatchObject([
          { reason: { name: "QAbortedError" } },
        ]);

        await expectClean();

        await expect(readdir(directory)).resolves.toHaveLength(0);
      }
    );

    it("when a callback leaves its streams open", async ({ setup }) => {
      const { manager, ds, cross, expectClean } = setup({ maxConnections: 1 });
      const left: AsyncIterator<unknown>[] = [];
      for (const open of ["bound", "manager", "cross"]) {
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await cross.withTables(
          { sources: { users: usersSource() } },
          async ({ dsDuck, ref }) => {
            const query = sql`SELECT * FROM ${ref.users}, range(100_000)`;
            const stream =
              open === "cross"
                ? cross.stream(statementOf(cross))
                : (open === "bound" ? dsDuck : ds).stream(query);
            await stream.next();
            left.push(stream);
          }
        );

        expect(manager.getStats().active).toBe(0);
      }
      await expectClean();
      for (const stream of left) {
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await expect(stream.next()).rejects.toBeInstanceOf(QErrors.Aborted);
      }
    });

    it("once the queries left by a callback are done", async ({ setup }) => {
      const { manager, ds, cross, expectClean } = setup({ maxConnections: 1 });
      const left: Promise<unknown>[] = [];
      await cross.withTables(
        { sources: { users: usersSource() } },
        async () => {
          left.push(ds.query(sql`SELECT sum(range) FROM range(20_000_000)`));
        }
      );

      expect(manager.getStats().active).toBe(0);

      const [result] = await Promise.all(left);

      expect(result).toMatchObject({ error: undefined });

      await expectClean();
    });
  });

  describe("shares its tables between the connections", () => {
    it.for([1, 2, 4])(
      "loads a cached source once (%s connections)",
      async (maxConnections, { conn, directory, setup }) => {
        const { ds, cross, expectClean } = setup({ maxConnections });
        const datasource = createSourceDatasource();
        const results = await Promise.all(
          callNames.map(
            async (name) =>
              await calls[name](
                { cross, ds, directory },
                { source: cached(datasource) }
              )
          )
        );

        expect(results).toStrictEqual(results.map(() => ids));
        expect(datasource.stream).toHaveBeenCalledOnce();
        await expect(countTables(conn, "_cache_")).resolves.toBe(1);

        await expectClean();
        await cross.close();

        await expect(countTables(conn)).resolves.toBe(0);
      }
    );

    describe("like with a single connection", () => {
      /** Everything visible of the cache, and the connection of each query. */
      const runScenario = async (cross: CrossQuery, ds: DuckdbDatasource) => {
        const tableNames: string[] = [];
        const connections: unknown[] = [];
        const trace: unknown[] = [];
        let isDown = false;
        const datasource = createSourceDatasource(async function* users() {
          if (isDown) {
            throw new Error("pg is down");
          }
          yield* [
            { id: 1, name: "a" },
            { id: 2, name: "b" },
          ];
        });
        const run = async (namespace = "pg", ttl = 60_000) => {
          let table = "";
          const { data, error, meta } = await cross.query(
            cross.queryBuilder
              .with({ users: usersSource(datasource, { namespace, ttl }) })
              .sql(({ ref, tables }) => {
                table = tables.users.getFullName();
                return sql<{
                  connection: number;
                  ids: string[];
                }>`SELECT current_connection_id()::INTEGER AS connection, list(name ORDER BY id) AS ids FROM ${ref.users}`;
              })
          );
          if (error !== undefined) {
            return error.code;
          }
          if (!tableNames.includes(table)) {
            tableNames.push(table);
          }
          connections.push(data[0]?.connection);
          const [span] = meta.getSpansByType("materialization");
          return {
            ids: data[0]?.ids,
            table: tableNames.indexOf(table),
            // waiting for the load or coming just after it: a matter of time
            origin:
              span?.origin === "cache-shared" ? "cache-hit" : span?.origin,
          };
        };
        const record = (step: string, results: unknown[]) => {
          trace.push({
            step,
            results,
            loads: datasource.stream.mock.calls.length,
            cached: cross.cache.entries().map(({ namespace, inUse }) => {
              return { namespace, inUse };
            }),
          });
        };
        record("loaded, then read", [await run(), await run(), await run()]);
        const together = await Promise.all([run("b"), run("b"), run("b")]);
        record(
          "loaded once for the calls at the same time",
          // any of them loads it
          together.map((result) => JSON.stringify(result)).toSorted()
        );
        cross.cache.invalidate({ namespace: "pg" });
        record("invalidated", [await run(), await run()]);
        const expiring = await run("short", 1);
        await sleep(10);
        record("expired", [expiring, await run("short", 1)]);
        await sleep(10);
        cross.cache.prune();
        isDown = true;
        record("not cached when it fails", [await run("down")]);
        isDown = false;
        record("loaded after a failure", [
          await run("down"),
          await run("down"),
        ]);
        const { data } = await ds.transactionOrThrow(async () => await run());
        record("not used in a transaction", [data]);
        await cross.cache.clear();
        record("cleared", [await run(), await run()]);
        return { trace, connections };
      };

      it.for(
        [1, 3].flatMap((max) =>
          (["memory", "directory"] as const).map(
            (storage) => [max, storage] as const
          )
        )
      )(
        "has the same cache for %s connections (%s)",
        async ([maxConnections, storage], { conn, directory, setup }) => {
          const params = storage === "memory" ? {} : { storage: { directory } };
          const singleDs = new DuckdbDatasource({ connection: conn });
          const singleCross = new CrossQuery({
            duckdb: singleDs,
            ...params,
          });
          const single = await runScenario(singleCross, singleDs);
          await singleCross.close();
          const { ds, cross, expectClean } = setup({ maxConnections }, params);
          const managed = await runScenario(cross, ds);

          expect(managed.trace).toStrictEqual(single.trace);
          // each query has read the tables from its own connection
          expect(new Set(single.connections).size).toBe(1);
          expect(managed.connections).toHaveLength(single.connections.length);
          expect(new Set(managed.connections).size).toBe(
            managed.connections.length
          );

          await expectClean();
        }
      );

      it("reads the same table from several connections at the same time", async ({
        setup,
      }) => {
        const { manager, cross, expectClean } = setup({ maxConnections: 3 });
        const datasource = createSourceDatasource();
        await cross.queryOrThrow(statementOf(cross, cached(datasource)));
        const allStarted = Promise.withResolvers<undefined>();
        let started = 0;
        const read = async () =>
          await cross.withTables(
            { sources: { users: cached(datasource) } },
            async ({ dsDuck, ref, tables }) => {
              started++;
              if (started === 3) {
                allStarted.resolve(undefined);
              }
              await allStarted.promise;

              expect(manager.getStats().active).toBe(3);
              expect(cross.cache.entries()).toMatchObject([{ inUse: 3 }]);

              const { data } = await dsDuck.queryOneOrThrow(
                sql<{
                  connection: number;
                  rows: number;
                }>`SELECT current_connection_id()::INTEGER AS connection, count(*)::INTEGER AS rows FROM ${ref.users}`
              );
              return { ...data, table: tables.users.getFullName() };
            }
          );
        const results = await Promise.all([read(), read(), read()]);

        expect(results.map(({ rows }) => rows)).toStrictEqual([2, 2, 2]);
        expect(new Set(results.map(({ table }) => table)).size).toBe(1);
        expect(new Set(results.map((r) => r.connection)).size).toBe(3);
        expect(datasource.stream).toHaveBeenCalledOnce();

        await expectClean();
      });
    });

    it("shares the loads in progress", async ({ setup }) => {
      const { manager, cross, expectClean } = setup(
        { maxConnections: 3 },
        { dedupeConcurrentLoads: true }
      );
      const { datasource, started, open } = createGatedDatasource();
      const run = async () =>
        await cross.query(statementOf(cross, usersSource(datasource)));
      const queries = [run(), run(), run()];
      await started;
      await vi.waitFor(() => {
        expect(manager.getStats().loading).toBe(3);
      });
      await sleep(20);
      open();
      const results = await Promise.all(queries);

      expect(results.map(({ data }) => data)).toStrictEqual([ids, ids, ids]);
      expect(datasource.stream).toHaveBeenCalledOnce();

      await expectClean();
    });

    it.for(["cache", "dedupe"])(
      "goes on loading for the others once aborted (%s)",
      async (kind, { conn, setup }) => {
        const { manager, cross, expectClean } = setup(
          { maxLoadingConnections: 2 },
          { dedupeConcurrentLoads: kind === "dedupe" }
        );
        const { datasource, started, open } = createGatedDatasource();
        const source =
          kind === "cache" ? cached(datasource) : usersSource(datasource);
        const controller = new AbortController();
        const first = cross.query(statementOf(cross, source), {
          signal: controller.signal,
        });
        await started;
        const second = cross.query(statementOf(cross, source));
        await vi.waitFor(() => {
          expect(manager.getStats().loading).toBe(2);
        });
        await sleep(20);
        controller.abort();

        // doesn't wait for the load
        await expect(first).resolves.toMatchObject({
          error: { code: "ABORTED" },
        });

        // it's on its connection: not given to another call yet
        const third = cross.query(statementOf(cross));
        await sleep(20);

        expect(manager.getStats()).toMatchObject({ loading: 2, waiting: 1 });

        open();

        await expect(second).resolves.toMatchObject({ data: ids });
        await expect(third).resolves.toMatchObject({ data: ids });

        expect(datasource.stream).toHaveBeenCalledOnce();

        await expectClean();

        await expect(countTables(conn, "_cache_")).resolves.toBe(
          kind === "cache" ? 1 : 0
        );
      }
    );

    it("aborts a shared load once nobody waits for it", async ({
      conn,
      setup,
    }) => {
      const { manager, cross, expectClean } = setup({ maxConnections: 2 });
      const { datasource, started } = createGatedDatasource();
      const controllers = [new AbortController(), new AbortController()];
      const queries = controllers.map(
        async ({ signal }) =>
          await cross.query(statementOf(cross, cached(datasource)), { signal })
      );
      await started;
      await vi.waitFor(() => {
        expect(manager.getStats().loading).toBe(2);
      });
      await sleep(20);
      controllers[0]?.abort();
      controllers[1]?.abort();
      const results = await Promise.all(queries);

      expect(results.map(({ error }) => error?.code)).toStrictEqual([
        "ABORTED",
        "ABORTED",
      ]);

      await expectClean();

      await expect(countTables(conn, "_cache_")).resolves.toBe(0);
    });

    it("keeps the connection of a slow load for more than 5 seconds", async ({
      setup,
    }) => {
      const { manager, cross, expectClean } = setup({ maxConnections: 2 });
      const { datasource, started, open } = createGatedDatasource();
      const controller = new AbortController();
      const run = async (signal?: AbortSignal) =>
        await cross.query(
          statementOf(cross, cached(datasource)),
          signal === undefined ? {} : { signal }
        );
      const first = run(controller.signal);
      await started;
      const second = run();
      await vi.waitFor(() => {
        expect(manager.getStats().loading).toBe(2);
      });
      await sleep(20);
      vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "performance"],
      });
      try {
        controller.abort();
        // `withConnection()` stops waiting for what runs nothing
        for (let elapsed = 0; elapsed < 20; elapsed++) {
          // oxlint-disable-next-line no-await-in-loop -- one after the other
          await vi.advanceTimersByTimeAsync(1000);
          // oxlint-disable-next-line no-await-in-loop -- the native work goes on
          await sleep(2);
        }

        expect(manager.getStats().loading).toBe(2);
      } finally {
        vi.useRealTimers();
      }
      open();

      await expect(second).resolves.toMatchObject({ data: ids });
      await expect(first).resolves.toMatchObject({
        error: { code: "ABORTED" },
      });

      await expectClean();
    });

    it("doesn't use a cached table in an older transaction", async ({
      setup,
    }) => {
      const { ds, cross, expectClean } = setup({ maxConnections: 2 });
      const datasource = createSourceDatasource();
      const begun = Promise.withResolvers<undefined>();
      const loaded = Promise.withResolvers<undefined>();
      const transaction = ds.transaction(async (tx) => {
        // the transaction only sees the tables that exist now
        await tx.queryOrThrow(sql`SELECT count(*) FROM duckdb_tables()`);
        begun.resolve(undefined);
        await loaded.promise;
        const { data, meta } = await cross.queryOrThrow(
          statementOf(cross, cached(datasource))
        );
        return {
          data,
          origins: meta
            .getSpansByType("materialization")
            .map(({ origin }) => origin),
        };
      });
      await begun.promise;
      await cross.queryOrThrow(statementOf(cross, cached(datasource)));
      loaded.resolve(undefined);

      await expect(transaction).resolves.toMatchObject({
        data: { data: ids, origins: ["loaded"] },
      });

      expect(datasource.stream).toHaveBeenCalledTimes(2);
      expect(cross.cache.size()).toBe(1);

      await expectClean();
    });

    it("cleans up its cache while all the connections are busy", async ({
      conn,
      setup,
    }) => {
      const { manager, cross, holdAll } = setup(
        { maxConnections: 1 },
        { cache: { pruneInterval: 20 } }
      );
      const expectCached = async (count: number) => {
        await vi.waitFor(async () => {
          await expect(countTables(conn, "_cache_")).resolves.toBe(count);
        });
      };
      const load = async (namespace: string, ttl: number) => {
        await cross.queryOrThrow(
          statementOf(cross, usersSource(undefined, { namespace, ttl }))
        );
      };
      await load("pruned", 100);
      await load("invalidated", 60_000);
      await load("cleared", 60_000);
      const release = await holdAll();
      // by the timer
      await expectCached(2);

      expect(cross.cache.invalidate({ namespace: "invalidated" })).toBe(1);

      await expectCached(1);
      await cross.cache.clear();

      await expect(countTables(conn, "_cache_")).resolves.toBe(0);

      release();
      await load("closed", 60_000);
      const releaseAgain = await holdAll();
      await cross.close();

      await expect(countTables(conn, "_cache_")).resolves.toBe(0);

      expect(manager.getStats()).toMatchObject({ active: 1, waiting: 0 });

      releaseAgain();
    });

    it("keeps a table used by another call until its end", async ({
      conn,
      setup,
    }) => {
      const { cross, expectClean } = setup({ maxConnections: 2 });
      const stream = cross.stream(statementOf(cross, cached()));
      await stream.next();
      cross.cache.invalidate({ namespace: "pg" });
      await cross.queryOrThrow(statementOf(cross, cached()));

      await expect(countTables(conn, "_cache_")).resolves.toBe(2);

      await expect(Array.fromAsync(stream)).resolves.toStrictEqual([{ id: 2 }]);

      await expectClean();
      await vi.waitFor(async () => {
        await expect(countTables(conn, "_cache_")).resolves.toBe(1);
      });
    });
  });

  describe("closes in any order", () => {
    it.for([
      ["cross", "memory"],
      ["cross", "directory"],
      ["manager", "memory"],
      ["manager", "directory"],
      ["both", "directory"],
    ] as const)(
      "%s first (%s)",
      async ([first, storage], { conn, directory, setup }) => {
        const { manager, cross } = setup(
          { closeGracePeriodMs: 0 },
          storage === "memory" ? {} : { storage: { directory } }
        );
        await cross.queryOrThrow(statementOf(cross, cached()));
        const { datasource, started } = createGatedDatasource();
        const running = cross.query(
          statementOf(cross, usersSource(datasource))
        );
        await started;

        await expect(countTables(conn, "_")).resolves.toBe(2);

        if (first === "cross") {
          await cross.close();
          await manager.close();
        } else if (first === "manager") {
          await manager.close();
          await cross.close();
        } else {
          await Promise.all([manager.close(), cross.close()]);
        }

        await expect(running).resolves.toMatchObject({
          error: { message: expect.any(String) },
        });
        await expect(countTables(conn, "_")).resolves.toBe(0);
        await expect(countAttached(conn)).resolves.toBe(0);
      }
    );

    it.for(["close", "idle"] as const)(
      "refuses the late queries of a withTables() callback (%s)",
      async (reason, { conn, setup }) => {
        // another connection is free
        const { ds, cross, expectClean } = setup({
          maxConnections: 2,
          ...(reason === "idle" ? { idleTimeoutMs: 50 } : {}),
        });
        await conn.run("CREATE TABLE late (id INTEGER)");
        const insert = sql`INSERT INTO late VALUES (1)`;
        const started = Promise.withResolvers<undefined>();
        const late = Promise.withResolvers<unknown>();
        const afterwards = Promise.withResolvers<unknown>();
        const calling = cross.withTables(
          { sources: { users: usersSource() } },
          async ({ signal }) => {
            started.resolve(undefined);
            // goes on once aborted, and its connection given back
            await vi.waitFor(() => {
              expect(signal?.aborted).toBe(true);
            });
            await sleep(50);
            late.resolve(
              await Promise.all([
                ds.query(insert),
                ds.transaction(async (tx) => await tx.queryOrThrow(insert)),
                Promise.allSettled([
                  ds.withConnection(async (held) => await held.query(insert)),
                ]),
                cross.query(statementOf(cross)),
              ])
            );
            setTimeout(() => {
              // not the callback anymore: a query like any other
              afterwards.resolve(ds.query(sql`SELECT 1 AS one`));
            }, 10);
          }
        );
        await started.promise;
        if (reason === "close") {
          await cross.close();
        }

        await expect(late.promise).resolves.toMatchObject([
          { error: { code: "ABORTED" } },
          { error: { code: "TRANSACTION_FAILED" } },
          [{ status: "rejected" }],
          { error: { message: expect.any(String) } },
        ]);

        await calling;
        const reader = await conn.runAndReadAll("FROM late");

        expect(reader.getRows()).toStrictEqual([]);
        await expect(afterwards.promise).resolves.toMatchObject({
          data: [{ one: 1 }],
        });

        await expectClean();
      }
    );

    it("lets the calls end with graceful, the waiting ones too", async ({
      setup,
    }) => {
      const { cross, expectClean } = setup({ maxConnections: 1 });
      const queries = [1, 2, 3].map(
        async () => await cross.query(statementOf(cross))
      );
      await cross.close({ graceful: true });
      const results = await Promise.all(queries);

      expect(results.map(({ data }) => data)).toStrictEqual([ids, ids, ids]);

      await expectClean();
    });
  });

  it("is closed before its manager and the instance with `using`", async ({
    directory,
  }) => {
    const run = async () => {
      using instance = await DuckDBInstance.create();
      await using manager = new DuckdbConnectionManager({ instance });
      const ds = new DuckdbDatasource({ connection: manager });
      await using cross = new CrossQuery({
        duckdb: ds,
        storage: { directory },
      });
      const closed = [
        vi.spyOn(cross, "close"),
        vi.spyOn(manager, "close"),
        vi.spyOn(instance, "closeSync"),
      ];
      const rows = await cross.queryOrThrow(statementOf(cross, cached()));
      return { rows: rows.data, closed };
    };
    const { rows, closed } = await run();
    const order = closed.map(({ mock }) => mock.invocationCallOrder[0] ?? 0);

    expect(rows).toStrictEqual(ids);
    expect(closed.map(({ mock }) => mock.calls.length)).toStrictEqual([
      1, 1, 1,
    ]);
    expect(order).toStrictEqual(order.toSorted((a, b) => a - b));
    await expect(readdir(directory)).resolves.toStrictEqual([]);
  });

  it.for([1, 3])(
    "loads on disk with %s connections",
    async (maxConnections, { conn, directory, setup }) => {
      const { ds, cross, expectClean } = setup(
        { maxConnections },
        { storage: { directory }, concurrency: 2 }
      );
      const results = await Promise.all(
        [...callNames, ...callNames].map(
          async (name) => await calls[name]({ cross, ds, directory })
        )
      );

      expect(results).toStrictEqual(results.map(() => ids));

      await expectClean();

      await expect(countAttached(conn)).resolves.toBe(0);
    }
  );
});

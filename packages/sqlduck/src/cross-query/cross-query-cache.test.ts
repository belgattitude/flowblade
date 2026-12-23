import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";

import { type DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import type { DatasourceInterface } from "@flowblade/core";
import {
  DuckdbConnectionManager,
  DuckdbDatasource,
  getConnectionLifecycle,
} from "@flowblade/source-duckdb";
import { sql } from "@flowblade/sql-tag";
import type { Logger } from "@logtape/logtape";
import type { Kysely } from "kysely";
import { describe, expect, vi } from "vitest";
import * as z from "zod";

import { createDummyKyselyDb } from "#tests/utils/create-dummy-kysely-db.ts";
import { createDuckTestIsolated } from "#tests/utils/duck-test.ts";

import { QueryExporter } from "../export/query-exporter.ts";
import { PreparedInsertStrategy } from "../loader/strategies/prepared-insert/prepared-insert-strategy.ts";
import { CrossQuery } from "./cross-query.ts";
import { kyselySource } from "./kysely-source.ts";

const it = createDuckTestIsolated();

type PgDB = { user: { id: number; name: string } };

const createDatasource = (
  rows: () => AsyncGenerator = async function* createDatasource() {
    yield { id: 1, name: "a" };
    yield { id: 2, name: "b" };
  }
) => {
  const db = createDummyKyselyDb<PgDB>("postgresql");
  return {
    queryBuilder: db,
    stream: vi.fn<typeof rows>(rows),
  } as unknown as DatasourceInterface & {
    queryBuilder: Kysely<PgDB>;
    stream: ReturnType<typeof vi.fn>;
  };
};

const schema = z.strictObject({ id: z.int32(), name: z.string() });

const usersSource = (
  ds: ReturnType<typeof createDatasource>,
  cache?: {
    namespace: string;
    ttl?: number | `${number}${"s" | "m"}`;
    tags?: string[];
  }
) =>
  kyselySource(ds, {
    query: (qb) => qb.selectFrom("user").select(["id", "name"]),
    schema,
    ...(cache === undefined ? {} : { cache }),
  });

const countTables = async (conn: DuckDBConnection, prefix: string) => {
  const reader = await conn.runAndReadAll(
    `SELECT count(*) AS count FROM duckdb_tables() WHERE table_name LIKE '\\${prefix}%' ESCAPE '\\'`
  );
  return Number(reader.getRowObjectsJS()[0]?.count);
};

const countAttached = async (conn: DuckDBConnection) => {
  const reader = await conn.runAndReadAll(
    "SELECT count(*) AS count FROM duckdb_databases() WHERE database_name LIKE 'crossquery%'"
  );
  return Number(reader.getRowObjectsJS()[0]?.count);
};

describe("CrossQuery on a DuckdbConnectionManager", () => {
  const createLogger = (
    warn: (message: string, params: unknown) => void
  ): Logger => {
    const ignore = () => undefined;
    return { warn, debug: ignore, info: ignore, error: ignore } as never;
  };
  const statement = (
    cross: CrossQuery,
    source: ReturnType<typeof usersSource>
  ) =>
    cross.queryBuilder
      .with({ users: source })
      .sql(
        ({ ref }) =>
          sql<{ id: number }>`SELECT id FROM ${ref.users} ORDER BY id`
      );

  it("drops the cached tables at the end of withConnection()", async ({
    conn,
  }) => {
    const manager = new DuckdbConnectionManager({ instance: conn.instance });
    const ds = new DuckdbDatasource({ connection: manager });
    const source = usersSource(createDatasource(), {
      namespace: "pg",
      ttl: "60s",
    });
    const held = await ds.withConnection(async (duckdb) => {
      const cross = new CrossQuery({ duckdb });
      await cross.queryOrThrow(statement(cross, source));
      return await countTables(conn, "_cache_");
    });

    expect(held).toBe(1);
    await expect(countTables(conn, "_cache_")).resolves.toBe(0);

    await manager.close();
  });

  it("prunes and closes a shared instance without held connection", async ({
    conn,
  }) => {
    const manager = new DuckdbConnectionManager({ instance: conn.instance });
    const ds = new DuckdbDatasource({ connection: manager });
    const cross = new CrossQuery({ duckdb: ds });
    const load = async (ttl: number) =>
      await ds.withConnection(
        async () =>
          await cross.queryOrThrow(
            statement(
              cross,
              usersSource(createDatasource(), { namespace: `ttl-${ttl}`, ttl })
            )
          )
      );
    await load(1);
    await setTimeout(5);
    cross.cache.prune();

    await vi.waitFor(async () => {
      await expect(countTables(conn, "_cache_")).resolves.toBe(0);
    });

    await load(60_000);

    await expect(countTables(conn, "_cache_")).resolves.toBe(1);

    await cross.cache.clear();

    await expect(countTables(conn, "_cache_")).resolves.toBe(0);

    await load(60_000);
    await cross.close();

    await expect(countTables(conn, "_cache_")).resolves.toBe(0);

    await manager.close();
  });

  const cached = (ds = createDatasource()) =>
    usersSource(ds, { namespace: "pg", ttl: "60s" });

  /** Ends when the `opened` gate does, whatever the signal of the stream. */
  const createGatedDatasource = () => {
    const started = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    const datasource = createDatasource(async function* gated() {
      yield { id: 1, name: "a" };
      started.resolve(undefined);
      await gate.promise;
      yield { id: 2, name: "b" };
    });
    return { datasource, started: started.promise, open: gate.resolve };
  };

  it.for([Infinity, 0])(
    "drops an expired table while all the connections are busy (maxQueueSize: %s)",
    async (maxQueueSize, { conn }) => {
      const manager = new DuckdbConnectionManager({
        instance: conn.instance,
        maxConnections: 1,
        maxQueueSize,
        acquireTimeoutMs: 20,
      });
      const ds = new DuckdbDatasource({ connection: manager });
      const cross = new CrossQuery({ duckdb: ds });
      const source = usersSource(createDatasource(), {
        namespace: "pg",
        ttl: 1,
      });
      await ds.withConnection(
        async () => await cross.queryOrThrow(statement(cross, source))
      );
      const busy = Promise.withResolvers<undefined>();
      const holding = ds.withConnection(async () => {
        await busy.promise;
      });
      await setTimeout(5);

      expect(cross.cache.prune()).toBe(1);

      await vi.waitFor(async () => {
        await expect(countTables(conn, "_cache_")).resolves.toBe(0);
      });

      expect(manager.getStats().active).toBe(1);

      busy.resolve(undefined);
      await holding;
      await manager.close();
    }
  );

  it("cleans up when closed after the manager", async ({ conn }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "crossquery-"));
    const manager = new DuckdbConnectionManager({ instance: conn.instance });
    const ds = new DuckdbDatasource({ connection: manager });
    const inMemory = new CrossQuery({ duckdb: ds });
    const inFile = new CrossQuery({
      duckdb: ds,
      storage: { file: path.join(directory, "cross.db") },
    });
    await ds.withConnection(async () => {
      await inMemory.queryOrThrow(statement(inMemory, cached()));
      await inFile.queryOrThrow(statement(inFile, cached()));
    });

    await expect(countTables(conn, "_cache_")).resolves.toBe(2);

    await manager.close();
    await inMemory.close();
    await inFile.close();

    await expect(countTables(conn, "_cache_")).resolves.toBe(0);
    await expect(countAttached(conn)).resolves.toBe(0);

    await rm(directory, { recursive: true, force: true });
  });

  it("logs a table that can't be dropped", async () => {
    const instance = await DuckDBInstance.create();
    const manager = new DuckdbConnectionManager({ instance });
    const ds = new DuckdbDatasource({ connection: manager });
    const warn = vi.fn<(message: string, params: unknown) => void>();
    const cross = new CrossQuery({ duckdb: ds, logger: createLogger(warn) });
    await ds.withConnection(
      async () => await cross.queryOrThrow(statement(cross, cached()))
    );
    await manager.close();
    instance.closeSync();
    await cross.close();

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("Could not drop the table"),
      {
        table: expect.stringContaining("_cache_"),
        errorMessage: expect.any(String),
      }
    );
  });

  it("drops the table of a source ending after its connection is closed", async ({
    conn,
  }) => {
    const manager = new DuckdbConnectionManager({ instance: conn.instance });
    const ds = new DuckdbDatasource({ connection: manager });
    const { datasource, started, open } = createGatedDatasource();
    const query = ds.withConnection(async (duckdb) => {
      const cross = new CrossQuery({ duckdb });
      return await cross.query(statement(cross, usersSource(datasource)));
    });
    await started;
    await manager.close({ gracePeriodMs: 0 });
    open(undefined);
    const { error } = await query;

    expect(error?.code).toBe("ABORTED");

    await vi.waitFor(async () => {
      await expect(countTables(conn, "_mat_")).resolves.toBe(0);
    });
  });

  it("keeps the connection of a shared load until its end", async ({
    conn,
  }) => {
    const manager = new DuckdbConnectionManager({
      instance: conn.instance,
      maxConnections: 2,
      acquireTimeoutMs: 100,
    });
    const ds = new DuckdbDatasource({ connection: manager });
    const cross = new CrossQuery({ duckdb: ds });
    const { datasource, started, open } = createGatedDatasource();
    const controller = new AbortController();
    const run = async (signal?: AbortSignal) =>
      await ds.withConnection(
        async () =>
          await cross.query(
            statement(cross, cached(datasource)),
            signal === undefined ? {} : { signal }
          )
      );
    const first = run(controller.signal);
    await started;
    const second = run();
    await vi.waitFor(() => {
      expect(manager.getStats().active).toBe(2);
    });
    // `second` waits for the load of `first`
    await setTimeout(20);
    controller.abort();
    const busy = Promise.withResolvers<undefined>();
    // takes the connection of `first` as soon as it's given back
    const third = ds.withConnection(async () => {
      await busy.promise;
    });
    const thirdSettled = Promise.allSettled([third]);
    open(undefined);
    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(firstResult.error?.code).toBe("ABORTED");
    expect(secondResult.error).toBeUndefined();

    busy.resolve(undefined);
    await thirdSettled;
    await cross.close();
    await manager.close();
  });

  it("closes with the connection when its first run starts after the callback", async ({
    conn,
  }) => {
    const manager = new DuckdbConnectionManager({ instance: conn.instance });
    const ds = new DuckdbDatasource({ connection: manager });
    const late = Promise.withResolvers<{ error?: unknown }>();
    await ds.withConnection(async (held) => {
      const cross = new CrossQuery({ duckdb: held });
      const { endSignal, track } = getConnectionLifecycle(held.getConnection());
      const runLate = async () => {
        late.resolve(await cross.query(statement(cross, cached())));
      };
      // the callback doesn't wait for it, the connection does
      endSignal?.addEventListener("abort", () => {
        void track(runLate());
      });
    });
    const result = await late.promise;

    expect(result.error).toBeUndefined();

    await vi.waitFor(async () => {
      await expect(countTables(conn, "_cache_")).resolves.toBe(0);
    });

    await manager.close();
  });

  it.for(["scratch", '"scratch-db"', '"select"'])(
    "finds a cached table whatever the current database (%s)",
    async (database, { conn }) => {
      await conn.run(`ATTACH ':memory:' AS ${database}`);
      const manager = new DuckdbConnectionManager({ instance: conn.instance });
      const ds = new DuckdbDatasource({ connection: manager });
      const cross = new CrossQuery({ duckdb: ds });
      const datasource = createDatasource();
      await ds.withConnection(async (held) => {
        await held.getConnection().run(`USE ${database}`);
        await cross.queryOrThrow(statement(cross, cached(datasource)));
      });
      const { data } = await ds.withConnection(
        async () =>
          await cross.queryOrThrow(statement(cross, cached(datasource)))
      );

      expect(data).toStrictEqual([{ id: 1 }, { id: 2 }]);
      expect(datasource.stream).toHaveBeenCalledOnce();

      await cross.close();

      await expect(countTables(conn, "_cache_")).resolves.toBe(0);

      await manager.close();
      await conn.run(`DETACH ${database}`);
    }
  );

  it("shares its file between concurrent instances", async ({ conn }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "crossquery-"));
    const manager = new DuckdbConnectionManager({ instance: conn.instance });
    const ds = new DuckdbDatasource({ connection: manager });
    const file = path.join(directory, "cross.db");
    const results = await Promise.all(
      Array.from(
        { length: 6 },
        async () =>
          await ds.withConnection(async (duckdb) => {
            const cross = new CrossQuery({ duckdb, storage: { file } });
            return await cross.query(
              statement(cross, usersSource(createDatasource()))
            );
          })
      )
    );

    expect(results.map(({ error }) => error)).toStrictEqual(
      results.map(() => undefined)
    );
    await expect(countAttached(conn)).resolves.toBe(0);

    await manager.close();
    await rm(directory, { recursive: true, force: true });
  });

  it("detaches its file at the end of withConnection()", async ({ conn }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "crossquery-"));
    const manager = new DuckdbConnectionManager({ instance: conn.instance });
    const ds = new DuckdbDatasource({ connection: manager });
    const run = async () =>
      await ds.withConnection(async (duckdb) => {
        const cross = new CrossQuery({
          duckdb,
          storage: { file: path.join(directory, "cross.db") },
        });
        return await cross.query(
          statement(cross, usersSource(createDatasource()))
        );
      });
    const first = await run();
    const second = await run();

    expect(first.error).toBeUndefined();
    expect(second.error).toBeUndefined();

    await manager.close();
    await rm(directory, { recursive: true, force: true });
  });

  it.for(["commit", "rollback"] as const)(
    "detaches its file at the end of a transaction (%s)",
    async (end, { conn }) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), "crossquery-"));
      const manager = new DuckdbConnectionManager({ instance: conn.instance });
      const ds = new DuckdbDatasource({ connection: manager });
      const { error } = await ds.transaction(async (tx) => {
        const cross = new CrossQuery({
          duckdb: tx.getConnection(),
          storage: { file: path.join(directory, "cross.db") },
        });
        await cross.queryOrThrow(
          statement(cross, usersSource(createDatasource()))
        );
        if (end === "rollback") {
          tx.rollback();
        }
      });

      expect(error?.code).toBe(end === "rollback" ? "ROLLED_BACK" : undefined);
      await expect(countAttached(conn)).resolves.toBe(0);

      await manager.close();
      await rm(directory, { recursive: true, force: true });
    }
  );

  it("detaches its file when first used after the end of withConnection()", async ({
    conn,
  }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "crossquery-"));
    const manager = new DuckdbConnectionManager({ instance: conn.instance });
    const ds = new DuckdbDatasource({ connection: manager });
    const storage = { file: path.join(directory, "cross.db") };
    const late = await ds.withConnection(
      async (duckdb) => new CrossQuery({ duckdb, storage })
    );
    const other = new CrossQuery({ duckdb: conn, storage });
    const source = usersSource(createDatasource());
    await other.queryOrThrow(statement(other, source));
    // finds the file attached by the other one
    const { error } = await late.query(statement(late, source));

    expect(error?.code).toBe("QUERY_FAILED");

    await other.close();
    await vi.waitFor(async () => {
      await expect(countAttached(conn)).resolves.toBe(0);
    });
    await manager.close();
    await rm(directory, { recursive: true, force: true });
  });

  it("drops the tables of a database whose name has to be quoted", async ({
    conn,
  }) => {
    await conn.run(`ATTACH ':memory:' AS "my-db"`);
    const manager = new DuckdbConnectionManager({
      instance: conn.instance,
      onConnect: async (connection) => {
        await connection.run(`USE "my-db"`);
      },
    });
    const ds = new DuckdbDatasource({ connection: manager });
    const cross = new CrossQuery({ duckdb: ds });
    const datasource = createDatasource();
    const load = async () =>
      await ds.withConnection(
        async () =>
          await cross.queryOrThrow(statement(cross, cached(datasource)))
      );
    await load();
    const { data } = await load();

    expect(data).toStrictEqual([{ id: 1 }, { id: 2 }]);
    expect(datasource.stream).toHaveBeenCalledOnce();
    await expect(countTables(conn, "_cache_")).resolves.toBe(1);

    // without a connection of the manager
    await cross.close();

    await expect(countTables(conn, "_cache_")).resolves.toBe(0);

    await manager.close();
  });

  it("applies the timeout while another query uses the connection", async ({
    conn,
  }) => {
    const manager = new DuckdbConnectionManager({ instance: conn.instance });
    const ds = new DuckdbDatasource({ connection: manager });
    const stop = new AbortController();
    const outcome = await ds.withConnection(async (duckdb) => {
      const slow = duckdb.query(
        sql`SELECT count(*) AS n FROM range(100000000000) t(i) WHERE i % 7 = 3`,
        { signal: stop.signal }
      );
      const cross = new CrossQuery({ duckdb });
      const result = await Promise.race([
        cross.query(statement(cross, usersSource(createDatasource())), {
          timeout: 50,
        }),
        setTimeout(4000, "waiting"),
      ]);
      stop.abort();
      await slow;
      return result;
    });

    expect(outcome).toMatchObject({ error: { code: "ABORTED" } });

    await manager.close();
  });

  it.for(["a manager", "a connection"] as const)(
    "drops the tables of a call not awaited by the transaction, on %s",
    async (type, { conn }) => {
      const connection =
        type === "a manager"
          ? new DuckdbConnectionManager({ instance: conn.instance })
          : conn;
      const ds = new DuckdbDatasource({ connection });
      const warn = vi.fn<(message: string, params: unknown) => void>();
      const loaded = Promise.withResolvers<undefined>();
      const calls: Promise<unknown>[] = [];
      const { error } = await ds.transaction(async (tx) => {
        const cross = new CrossQuery({
          duckdb: tx.getConnection(),
          logger: createLogger(warn),
        });
        calls.push(
          cross.query(
            cross.queryBuilder
              .with({ users: usersSource(createDatasource()) })
              .sql(({ ref }) => {
                loaded.resolve(undefined);
                return sql`SELECT * FROM ${ref.users}`;
              })
          )
        );
        await loaded.promise;
      });
      await Promise.all(calls);

      expect(error).toBeUndefined();
      expect(warn).not.toHaveBeenCalled();
      await expect(countTables(conn, "_mat_")).resolves.toBe(0);

      if (connection instanceof DuckdbConnectionManager) {
        await connection.close();
      }
    }
  );

  it("keeps its file for the others after a rolled back transaction", async ({
    conn,
  }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "crossquery-"));
    const file = path.join(directory, "cross.db");
    const ds = new DuckdbDatasource({ connection: conn });
    const cross = new CrossQuery({ duckdb: ds, storage: { file } });
    const run = async () =>
      await cross.query(statement(cross, usersSource(createDatasource())));
    await ds.transaction(async (tx) => {
      await run();
      tx.rollback();
    });
    const { error } = await run();

    expect(error).toBeUndefined();

    await cross.close();

    await expect(countAttached(conn)).resolves.toBe(0);

    await rm(directory, { recursive: true, force: true });
  });

  it("closes after its file was detached by someone else", async ({ conn }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "crossquery-"));
    const cross = new CrossQuery({
      duckdb: conn,
      storage: { file: path.join(directory, "cross.db") },
    });
    const run = async () =>
      await cross.query(statement(cross, usersSource(createDatasource())));
    await run();
    const reader = await conn.runAndReadAll(
      "SELECT database_name AS name FROM duckdb_databases() WHERE database_name LIKE 'crossquery%'"
    );
    const [attached] = reader.getRowObjectsJson() as { name: string }[];
    await conn.run(`DETACH ${attached?.name}`);
    await cross.close();
    const { error } = await run();

    expect(error).toBeUndefined();

    await cross.close();
    await rm(directory, { recursive: true, force: true });
  });
});

describe("CrossQuery cache", () => {
  const run = async (
    cross: CrossQuery,
    source: ReturnType<typeof usersSource>
  ) =>
    await cross.query(
      cross.queryBuilder
        .with({ users: source })
        .sql(
          ({ ref }) =>
            sql<{ id: number }>`SELECT id FROM ${ref.users} ORDER BY id`
        )
    );

  it("loads once and keeps the table between runs", async ({ conn }) => {
    const ds = createDatasource();
    const cross = new CrossQuery({ duckdb: conn });
    const source = usersSource(ds, { namespace: "pg", ttl: "60s" });

    const first = await run(cross, source);
    const second = await run(cross, source);

    expect(first.data).toStrictEqual([{ id: 1 }, { id: 2 }]);
    expect(second.data).toStrictEqual([{ id: 1 }, { id: 2 }]);
    expect(ds.stream).toHaveBeenCalledOnce();
    expect(cross.cache.size()).toBe(1);
    await expect(countTables(conn, "_cache_")).resolves.toBe(1);

    // a miss loads and keeps the table, a hit has no ddl and no load time
    const [missed] = first.meta.getSpansByType("materialization");

    expect(missed).toMatchObject({ alias: "users", origin: "cache-miss" });
    expect(missed?.ddl).not.toBe("");

    const [hit] = second.meta.getSpansByType("materialization");

    expect(hit).toMatchObject({
      alias: "users",
      origin: "cache-hit",
      ddl: "",
      timeMs: 0,
      affectedRows: 2,
    });

    // cached tables are given back, not dropped
    const [cleanup] = second.meta.getSpansByType("cross-query:cleanup");

    expect(cleanup?.affectedRows).toBe(0);

    await cross.close();

    await expect(countTables(conn, "_cache_")).resolves.toBe(0);
  });

  it("reports rows actually materialized when conflicts are ignored", async ({
    conn,
  }) => {
    const ds = createDatasource(async function* duplicateRows() {
      yield { id: 1, name: "first" };
      yield { id: 1, name: "duplicate" };
      yield { id: 2, name: "second" };
    });
    const source = kyselySource(ds, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({
        id: z.int32().meta({ primaryKey: true }),
        name: z.string(),
      }),
      cache: { namespace: "pg", ttl: "60s" },
    });
    const cross = new CrossQuery({
      duckdb: conn,
      strategy: new PreparedInsertStrategy({ onConflict: "ignore" }),
    });

    const result = await cross.query(
      cross.queryBuilder
        .with({ users: source })
        .sql(
          ({ ref }) =>
            sql<{ id: number }>`SELECT id FROM ${ref.users} ORDER BY id`
        )
    );

    expect(result.error).toBeUndefined();
    expect(result.data).toStrictEqual([{ id: 1 }, { id: 2 }]);
    expect(result.meta.getSpansByType("materialization")[0]?.affectedRows).toBe(
      2
    );
    expect(cross.cache.entries()[0]?.rows).toBe(2);

    await cross.close();
  });

  it("rejects an already-aborted call even when its source is cached", async ({
    conn,
  }) => {
    const ds = createDatasource();
    const cross = new CrossQuery({ duckdb: conn });
    const source = usersSource(ds, { namespace: "pg", ttl: "60s" });
    await run(cross, source);
    const controller = new AbortController();
    controller.abort(new Error("stop"));
    let callbackCalled = false;

    const result = await cross.query(
      cross.queryBuilder.with({ users: source }).sql(({ ref }) => {
        callbackCalled = true;
        return sql`SELECT id FROM ${ref.users}`;
      }),
      { signal: controller.signal }
    );

    expect(result.error?.code).toBe("ABORTED");
    expect(callbackCalled).toBe(false);

    await cross.close();
  });

  it("bypasses the cache in a transaction so rollback leaves no entry", async ({
    conn,
  }) => {
    const dsDuck = new DuckdbDatasource({ connection: conn });
    const cross = new CrossQuery({ duckdb: dsDuck });
    const ds = createDatasource();
    const source = usersSource(ds, { namespace: "pg", ttl: "60s" });

    const transaction = await dsDuck.transaction(async () => {
      const result = await run(cross, source);

      expect(result.error).toBeUndefined();

      throw new Error("force rollback");
    });

    expect(transaction.error).toBeDefined();
    expect(cross.cache.size()).toBe(0);
    await expect(countTables(conn, "_mat_")).resolves.toBe(0);

    const afterRollback = await run(cross, source);

    expect(afterRollback.error).toBeUndefined();
    expect(ds.stream).toHaveBeenCalledTimes(2);
    expect(cross.cache.size()).toBe(1);

    await cross.close();
  });

  it("defers expired cache pruning until after a transaction", async ({
    conn,
  }) => {
    const dsDuck = new DuckdbDatasource({ connection: conn });
    const cross = new CrossQuery({ duckdb: dsDuck });
    const ds = createDatasource();
    const source = usersSource(ds, { namespace: "pg", ttl: 1 });
    await run(cross, source);
    await setTimeout(10);

    const transaction = await dsDuck.transaction(async () => {
      const result = await run(cross, source);

      expect(result.error).toBeUndefined();

      throw new Error("force rollback");
    });

    expect(transaction.error).toBeDefined();
    expect(cross.cache.size()).toBe(1);
    await expect(countTables(conn, "_cache_")).resolves.toBe(1);

    const afterRollback = await run(cross, source);

    expect(afterRollback.error).toBeUndefined();
    expect(ds.stream).toHaveBeenCalledTimes(3);
    await expect(countTables(conn, "_cache_")).resolves.toBe(1);

    await cross.close();
  });

  it("rejects cache clearing inside a transaction before mutating entries", async ({
    conn,
  }) => {
    const dsDuck = new DuckdbDatasource({ connection: conn });
    const cross = new CrossQuery({ duckdb: dsDuck });
    const source = usersSource(createDatasource(), {
      namespace: "pg",
      ttl: "60s",
    });
    await run(cross, source);

    const transaction = await dsDuck.transaction(async () => {
      await expect(cross.cache.clear()).rejects.toThrow(
        /outside.*transaction/i
      );

      throw new Error("force rollback");
    });

    expect(transaction.error).toBeDefined();
    expect(cross.cache.size()).toBe(1);
    await expect(countTables(conn, "_cache_")).resolves.toBe(1);

    await cross.close();
  });

  it("does not leave a materialization untracked when close races its final count", async ({
    conn,
  }) => {
    const dsDuck = new DuckdbDatasource({ connection: conn });
    const countStarted = Promise.withResolvers<undefined>();
    const continueCount = Promise.withResolvers<undefined>();
    const continueCallback = Promise.withResolvers<undefined>();
    const countRows = dsDuck.queryOneOrThrow.bind(dsDuck);
    vi.spyOn(dsDuck, "queryOneOrThrow").mockImplementation(
      async (query, options) => {
        countStarted.resolve(undefined);
        await continueCount.promise;
        return await countRows(query, options);
      }
    );
    const cross = new CrossQuery({ duckdb: dsDuck });
    const callback = vi.fn<() => Promise<void>>(async () => {
      await continueCallback.promise;
    });
    const queryPromise = cross.withTables(
      { sources: { users: usersSource(createDatasource()) } },
      callback
    );
    queryPromise.catch(() => undefined);

    await countStarted.promise;
    const closing = cross.close();
    continueCount.resolve(undefined);
    const closedWithoutCallback = await Promise.race([
      closing.then(() => true),
      setTimeout(100).then(() => false),
    ]);

    continueCallback.resolve(undefined);
    await queryPromise.catch(() => undefined);
    await closing;

    expect(closedWithoutCallback).toBe(true);
    expect(callback).not.toHaveBeenCalled();
    await expect(countTables(conn, "_mat_")).resolves.toBe(0);
  });

  it("aborts an export on close and releases its tables after COPY stops", async ({
    conn,
  }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "cross-export-"));
    const dsDuck = new DuckdbDatasource({ connection: conn });
    const copyStarted = Promise.withResolvers<AbortSignal | undefined>();
    const letCopyFinish = Promise.withResolvers<undefined>();
    const queryOrThrow = dsDuck.queryOrThrow.bind(dsDuck);
    vi.spyOn(dsDuck, "queryOrThrow").mockImplementation(
      async (query, options) => {
        const signal = options?.signal;
        copyStarted.resolve(signal);
        const abort = Promise.withResolvers<never>();
        const onAbort = () => {
          abort.reject(
            signal?.reason instanceof Error
              ? signal.reason
              : new Error(String(signal?.reason))
          );
        };
        if (signal === undefined) {
          await letCopyFinish.promise;
        } else {
          signal.addEventListener("abort", onAbort, { once: true });
          try {
            await Promise.race([letCopyFinish.promise, abort.promise]);
          } finally {
            signal.removeEventListener("abort", onAbort);
          }
        }
        return await queryOrThrow(query, options);
      }
    );
    const cross = new CrossQuery({ duckdb: dsDuck });
    const statement = cross.queryBuilder
      .with({ users: usersSource(createDatasource()) })
      .sql(({ ref }) => sql`SELECT id FROM ${ref.users}`);
    const exporting = new QueryExporter({ datasource: dsDuck }).toFile({
      source: statement,
      format: { type: "csv" },
      file: path.join(directory, "users.csv"),
    });
    exporting.catch(() => undefined);

    try {
      const signal = await copyStarted.promise;
      const closing = cross.close();
      const closed = await Promise.race([
        closing.then(() => true),
        setTimeout(100).then(() => false),
      ]);
      letCopyFinish.resolve(undefined);
      await exporting.catch(() => undefined);
      await closing;

      expect(signal?.aborted).toBe(true);
      expect(closed).toBe(true);
      await expect(countTables(conn, "_mat_")).resolves.toBe(0);
    } finally {
      letCopyFinish.resolve(undefined);
      await exporting.catch(() => undefined);
      await cross.close().catch(() => undefined);
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("waits for an active file-backed query before detaching storage when graceful", async ({
    conn,
  }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "cross-close-"));
    const cross = new CrossQuery({
      duckdb: conn,
      storage: { file: path.join(directory, "storage.duckdb") },
    });
    const ds = createDatasource();
    const started = Promise.withResolvers<undefined>();
    const paused = Promise.withResolvers<undefined>();
    const queryPromise = cross.withTables(
      { sources: { users: usersSource(ds) } },
      async ({ dsDuck, ref }) => {
        started.resolve(undefined);
        await paused.promise;
        const { data } = await dsDuck.queryOrThrow(
          sql<{ id: number }>`SELECT id FROM ${ref.users} ORDER BY id`
        );
        return data;
      }
    );
    try {
      await started.promise;
      let closeFinished = false;
      const closing = (async () => {
        await cross.close({ graceful: true });
        closeFinished = true;
      })();
      await Promise.resolve();

      expect(closeFinished).toBe(false);

      paused.resolve(undefined);

      await expect(queryPromise).resolves.toStrictEqual([{ id: 1 }, { id: 2 }]);

      await closing;

      expect(closeFinished).toBe(true);
    } finally {
      paused.resolve(undefined);
      await queryPromise.catch(() => undefined);
      await cross.close().catch(() => undefined);
      await rm(directory, { recursive: true, force: true });
    }
  });

  describe("close()", () => {
    const startPausedQuery = async (
      cross: CrossQuery,
      conn: DuckDBConnection
    ) => {
      const ds = createDatasource();
      const started = Promise.withResolvers<undefined>();
      const paused = Promise.withResolvers<undefined>();
      const queryPromise = cross.withTables(
        {
          sources: {
            users: usersSource(ds, { namespace: "ns", ttl: "10m" }),
            raw: usersSource(ds),
          },
        },
        async ({ dsDuck, ref }) => {
          started.resolve(undefined);
          await paused.promise;
          const { data } = await dsDuck.queryOrThrow(
            sql<{ id: number }>`SELECT id FROM ${ref.users} ORDER BY id`
          );
          return data;
        }
      );
      // a close in progress can make it reject, it is asserted where it matters
      queryPromise.catch(() => undefined);
      await started.promise;

      await expect(countTables(conn, "_cache_")).resolves.toBe(1);

      return { queryPromise, paused };
    };

    it("closes immediately by default: aborts the active calls and drops the tables", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const { queryPromise, paused } = await startPausedQuery(cross, conn);
      try {
        // doesn't wait for the paused query
        await cross.close();

        await expect(countTables(conn, "_cache_")).resolves.toBe(0);
        await expect(countTables(conn, "_mat_")).resolves.toBe(0);

        paused.resolve(undefined);
        await queryPromise.catch(() => undefined);

        await expect(countTables(conn, "_cache_")).resolves.toBe(0);
        await expect(countTables(conn, "_mat_")).resolves.toBe(0);
      } finally {
        paused.resolve(undefined);
        await queryPromise.catch(() => undefined);
      }
    });

    it("aborts the signal given to the query callback", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const ds = createDatasource();
      const started = Promise.withResolvers<AbortSignal | undefined>();
      const paused = Promise.withResolvers<undefined>();
      const queryPromise = cross.withTables(
        { sources: { users: usersSource(ds) } },
        async ({ dsDuck, signal }) => {
          started.resolve(signal);
          await paused.promise;
          return await dsDuck.query(sql<{ id: number }>`SELECT 1 AS id`);
        }
      );
      queryPromise.catch(() => undefined);
      const signal = await started.promise;

      expect(signal?.aborted).toBe(false);

      await cross.close();

      expect(signal?.aborted).toBe(true);

      paused.resolve(undefined);
      await queryPromise.catch(() => undefined);
    });

    it("rejects new calls while closing, and works again once closed", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const ds = createDatasource();
      const source = usersSource(ds);
      const closing = cross.close({ graceful: true });
      const rejected = await run(cross, source);

      expect(rejected.error?.message).toContain("closing");

      await closing;
      const result = await run(cross, source);

      expect(result.error).toBeUndefined();
    });

    it("graceful: aborts the calls still running after the timeout", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const { queryPromise, paused } = await startPausedQuery(cross, conn);
      try {
        const start = Date.now();
        await cross.close({ graceful: { timeout: 100 } });
        const elapsed = Date.now() - start;

        expect(elapsed).toBeGreaterThanOrEqual(90);
        expect(elapsed).toBeLessThan(2000);
        await expect(countTables(conn, "_cache_")).resolves.toBe(0);
        await expect(countTables(conn, "_mat_")).resolves.toBe(0);
      } finally {
        paused.resolve(undefined);
        await queryPromise.catch(() => undefined);
      }
    });

    it("graceful: doesn't abort a call that finishes in time", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const { queryPromise, paused } = await startPausedQuery(cross, conn);
      const closing = cross.close({ graceful: { timeout: "5s" } });
      await setTimeout(50);
      paused.resolve(undefined);

      await expect(queryPromise).resolves.toStrictEqual([{ id: 1 }, { id: 2 }]);

      await closing;
    });

    it("rejects an invalid graceful timeout", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });

      await expect(
        cross.close({ graceful: { timeout: "abc" as "1s" } })
      ).rejects.toThrow("Invalid cache ttl");
    });

    it("doesn't hang on a stream that is never consumed to the end", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const ds = createDatasource();
      const stream = cross.stream(
        cross.queryBuilder
          .with({ users: usersSource(ds) })
          .sql(({ ref }) => sql`SELECT id FROM ${ref.users}`)
      );
      const iterator = stream[Symbol.asyncIterator]();
      await iterator.next();
      // the DuckDB connection is busy with the open result of the stream: the
      // tables can't be dropped, but close() must not wait for the consumer
      await cross.close();
      await iterator.return?.();

      await expect(countTables(conn, "_mat_")).resolves.toBeLessThanOrEqual(1);
    });
  });

  it("doesn't keep sources without cache", async ({ conn }) => {
    const ds = createDatasource();
    const cross = new CrossQuery({ duckdb: conn });
    const source = usersSource(ds);
    await run(cross, source);
    await run(cross, source);

    expect(ds.stream).toHaveBeenCalledTimes(2);
    await expect(countTables(conn, "_mat_")).resolves.toBe(0);
  });

  it("shares a single load between concurrent runs", async ({ conn }) => {
    const ds = createDatasource();
    const cross = new CrossQuery({ duckdb: conn });
    const source = usersSource(ds, { namespace: "pg", ttl: "60s" });
    const results = await Promise.all([
      run(cross, source),
      run(cross, source),
      run(cross, source),
    ]);

    expect(results.every((r) => r.error === undefined)).toBe(true);
    // one run loaded, the others waited for it
    expect(
      results
        .map((r) => r.meta.getSpansByType("materialization")[0]?.origin)
        .toSorted((a, b) => String(a).localeCompare(String(b)))
    ).toStrictEqual(["cache-miss", "cache-shared", "cache-shared"]);
    expect(ds.stream).toHaveBeenCalledOnce();

    await cross.close();
  });

  it("doesn't keep a load invalidated while it was running", async ({
    conn,
  }) => {
    const gate = Promise.withResolvers<undefined>();
    let reads = 0;
    const ds = createDatasource(async function* rows() {
      reads++;
      // the read of the first run happens before the "write"
      if (reads === 1) {
        await gate.promise;
      }
      yield { id: reads, name: "a" };
    });
    const cross = new CrossQuery({ duckdb: conn });
    const source = usersSource(ds, {
      namespace: "pg",
      ttl: "60s",
      tags: ["users"],
    });

    const first = run(cross, source);
    await vi.waitFor(() => {
      expect(reads).toBe(1);
    });

    // the data changes, the application invalidates: the load is in progress
    expect(cross.cache.invalidate({ tags: ["users"] })).toBe(1);

    gate.resolve(undefined);

    const firstResult = await first;

    expect(firstResult.data).toStrictEqual([{ id: 1 }]);
    // used by its run only, not reported as kept
    expect(firstResult.meta.getSpansByType("materialization")[0]?.origin).toBe(
      "loaded"
    );
    expect(cross.cache.size()).toBe(0);

    await vi.waitFor(async () => {
      await expect(countTables(conn, "_cache_")).resolves.toBe(0);
    });

    // the next run reads again, and keeps it
    const second = await run(cross, source);

    expect(second.data).toStrictEqual([{ id: 2 }]);
    expect(cross.cache.size()).toBe(1);

    await cross.close();
  });

  it("separates namespaces", async ({ conn }) => {
    const dsA = createDatasource();
    const dsB = createDatasource(async function* dsB() {
      yield { id: 9, name: "z" };
    });
    const cross = new CrossQuery({ duckdb: conn });
    const a = await run(
      cross,
      usersSource(dsA, { namespace: "tenant:a", ttl: "60s" })
    );
    const b = await run(
      cross,
      usersSource(dsB, { namespace: "tenant:b", ttl: "60s" })
    );

    expect(a.data).toStrictEqual([{ id: 1 }, { id: 2 }]);
    expect(b.data).toStrictEqual([{ id: 9 }]);
    expect(cross.cache.size()).toBe(2);

    await cross.close();
  });

  it("reloads after invalidation by tag", async ({ conn }) => {
    const ds = createDatasource();
    const cross = new CrossQuery({ duckdb: conn });
    const source = usersSource(ds, {
      namespace: "pg",
      ttl: "60s",
      tags: ["users"],
    });
    await run(cross, source);

    expect(cross.cache.invalidate({ tags: ["other"] })).toBe(0);
    expect(cross.cache.invalidate({ tags: ["users"] })).toBe(1);

    // the unused table is dropped right away (not awaited)
    await vi.waitFor(async () => {
      await expect(countTables(conn, "_cache_")).resolves.toBe(0);
    });
    await run(cross, source);

    expect(ds.stream).toHaveBeenCalledTimes(2);

    await cross.close();
  });

  it("reloads once the ttl is over and prunes the old table", async ({
    conn,
  }) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const ds = createDatasource();
      const cross = new CrossQuery({ duckdb: conn });
      const source = usersSource(ds, { namespace: "pg", ttl: "1s" });
      await run(cross, source);
      vi.setSystemTime(Date.now() + 1500);
      await run(cross, source);

      expect(ds.stream).toHaveBeenCalledTimes(2);

      await vi.waitFor(async () => {
        await expect(countTables(conn, "_cache_")).resolves.toBe(1);
      });
      await cross.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't cache a failed load and leaves no table", async ({ conn }) => {
    const ds = createDatasource(async function* ds() {
      yield { id: 1, name: "a" };
      throw new Error("source down");
    });
    const cross = new CrossQuery({ duckdb: conn });
    const result = await run(
      cross,
      usersSource(ds, { namespace: "pg", ttl: "60s" })
    );

    expect(result.error?.code).toBe("QUERY_FAILED");
    expect(cross.cache.size()).toBe(0);
    await expect(countTables(conn, "_cache_")).resolves.toBe(0);
  });

  describe("entries", () => {
    it("lists the cached tables with their ttl, tags and namespace", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const before = Date.now();

      await run(
        cross,
        usersSource(createDatasource(), {
          namespace: "pg",
          ttl: "10m",
          tags: ["users"],
        })
      );

      const [entry, ...others] = cross.cache.entries();

      expect(others).toHaveLength(0);
      expect(entry).toMatchObject({
        namespace: "pg",
        tags: ["users"],
        inUse: 0,
      });
      expect(entry?.tableName).toMatch(/_cache_users_\w+$/);
      // detected from the dialect of the datasource
      expect(entry?.sourceDatabase).toBe("kysely/pg");
      expect(entry?.loadedAt.getTime()).toBeGreaterThanOrEqual(before);
      // what the first call spent loading the table, kept for the next ones
      expect(entry?.rows).toBe(2);
      expect(entry?.loadTimeMs).toBeGreaterThanOrEqual(0);
      expect(
        (entry?.expiresAt.getTime() ?? 0) - (entry?.loadedAt.getTime() ?? 0)
      ).toBe(600_000);
      await expect(countTables(conn, "_cache_")).resolves.toBe(1);
    });

    it("keeps the source database, also reported in the span", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const source = kyselySource(createDatasource(), {
        query: (qb) => qb.selectFrom("user").select(["id", "name"]),
        schema,
        cache: { namespace: "pg", ttl: "10m" },
        sourceDatabase: "kysely/pg:reporting",
      });

      const first = await run(cross, source);
      const second = await run(cross, source);

      expect(cross.cache.entries()[0]?.sourceDatabase).toBe(
        "kysely/pg:reporting"
      );

      // a hit reports it too
      for (const result of [first, second]) {
        expect(result.meta.getSpansByType("materialization")[0]).toMatchObject({
          alias: "users",
          sourceDatabase: "kysely/pg:reporting",
        });
      }
    });

    it("keeps the load time of the first call, whatever the next calls do", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const ds = createDatasource(async function* slow() {
        await setTimeout(50);
        yield { id: 1, name: "a" };
      });
      const source = usersSource(ds, { namespace: "pg", ttl: "10m" });

      const first = await run(cross, source);
      const [loaded] = cross.cache.entries();
      const second = await run(cross, source);

      const [span] = first.meta.getSpansByType("materialization");

      expect(loaded?.loadTimeMs).toBeGreaterThanOrEqual(40);
      expect(loaded?.loadTimeMs).toBe(span?.timeMs);
      // a hit has no load time in its span (0), the entry still has the real one
      expect(second.meta.getSpansByType("materialization")[0]?.timeMs).toBe(0);
      expect(cross.cache.entries()[0]?.loadTimeMs).toBe(loaded?.loadTimeMs);
    });

    it("is empty without cached sources, after invalidation and after clear", async ({
      conn,
    }) => {
      const cross = new CrossQuery({ duckdb: conn });
      await run(cross, usersSource(createDatasource()));

      expect(cross.cache.entries()).toStrictEqual([]);

      const cached = usersSource(createDatasource(), {
        namespace: "pg",
        ttl: "10m",
        tags: ["users"],
      });
      await run(cross, cached);

      expect(cross.cache.entries()).toHaveLength(1);

      cross.cache.invalidate({ tags: ["users"] });

      expect(cross.cache.entries()).toStrictEqual([]);

      await run(cross, cached);

      expect(cross.cache.entries()).toHaveLength(1);

      await cross.cache.clear();

      expect(cross.cache.entries()).toStrictEqual([]);
    });

    it("shows the table in use while a call is running", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      let inUse: number | undefined;

      await cross.query(
        cross.queryBuilder
          .with({
            users: usersSource(createDatasource(), {
              namespace: "pg",
              ttl: "10m",
            }),
          })
          .sql(({ ref }) => {
            inUse = cross.cache.entries()[0]?.inUse;
            return sql`SELECT id FROM ${ref.users}`;
          })
      );

      expect(inUse).toBe(1);
      expect(cross.cache.entries()[0]?.inUse).toBe(0);
    });
  });

  describe("releases the tables when a call fails", () => {
    const ordersSource = (ds: ReturnType<typeof createDatasource>) =>
      kyselySource(ds, {
        query: (qb) => qb.selectFrom("user").select(["id", "name"]),
        schema,
      });

    it("drops the tables not cached and keeps the cached ones when the query is invalid", async ({
      conn,
    }) => {
      const cached = createDatasource();
      const cross = new CrossQuery({ duckdb: conn });

      const result = await cross.query(
        cross.queryBuilder
          .with({
            users: usersSource(cached, { namespace: "pg", ttl: "60s" }),
            others: ordersSource(createDatasource()),
          })
          .sql(() => sql`SELECT * FROM missing_table`)
      );

      expect(result.error?.code).toBe("QUERY_FAILED");
      await expect(countTables(conn, "_mat_")).resolves.toBe(0);
      // the cached table is valid, it is kept for the next call
      await expect(countTables(conn, "_cache_")).resolves.toBe(1);
      expect(cross.cache.size()).toBe(1);

      const next = await run(
        cross,
        usersSource(cached, { namespace: "pg", ttl: "60s" })
      );

      expect(next.data).toStrictEqual([{ id: 1 }, { id: 2 }]);
      expect(cached.stream).toHaveBeenCalledOnce();
    });

    it("drops the tables not cached when a cached source fails", async ({
      conn,
    }) => {
      const failing = createDatasource(async function* failing() {
        yield { id: 1, name: "a" };
        throw new Error("source down");
      });
      const cross = new CrossQuery({ duckdb: conn, concurrency: 1 });

      const result = await cross.query(
        cross.queryBuilder
          .with({
            // loaded first, then the cached source fails
            others: ordersSource(createDatasource()),
            users: usersSource(failing, { namespace: "pg", ttl: "60s" }),
          })
          .sql(({ ref }) => sql`SELECT id FROM ${ref.users}`)
      );

      expect(result.error?.code).toBe("QUERY_FAILED");
      await expect(countTables(conn, "_mat_")).resolves.toBe(0);
      await expect(countTables(conn, "_cache_")).resolves.toBe(0);
      expect(cross.cache.size()).toBe(0);
    });

    it("lets the next call load again after a failed load", async ({
      conn,
    }) => {
      let attempt = 0;
      const flaky = createDatasource(async function* flaky() {
        attempt += 1;
        yield { id: 1, name: "a" };
        if (attempt === 1) {
          throw new Error("source down");
        }
      });
      const cross = new CrossQuery({ duckdb: conn });
      const source = usersSource(flaky, { namespace: "pg", ttl: "60s" });

      const failed = await run(cross, source);
      const retried = await run(cross, source);

      expect(failed.error?.code).toBe("QUERY_FAILED");
      expect(retried.error).toBeUndefined();
      expect(retried.data).toStrictEqual([{ id: 1 }]);
      await expect(countTables(conn, "_cache_")).resolves.toBe(1);
    });

    it("lets the concurrent calls fail without leaving a table", async ({
      conn,
    }) => {
      const down = createDatasource(async function* down() {
        yield { id: 1, name: "a" };
        await Promise.resolve();
        throw new Error("source down");
      });
      const cross = new CrossQuery({ duckdb: conn });
      const source = usersSource(down, { namespace: "pg", ttl: "60s" });

      const results = await Promise.all([
        run(cross, source),
        run(cross, source),
        run(cross, source),
      ]);

      for (const result of results) {
        expect(result.error?.code).toBe("QUERY_FAILED");
      }

      expect(cross.cache.size()).toBe(0);
      await expect(countTables(conn, "_cache_")).resolves.toBe(0);
      await expect(countTables(conn, "_mat_")).resolves.toBe(0);
    });
  });

  describe("ttl", () => {
    const at = (offsetMs: number) => {
      vi.setSystemTime(new Date("2030-01-01T00:00:00Z").getTime() + offsetMs);
    };

    it("uses the ttl of the CrossQuery when the source has none", async ({
      conn,
    }) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        at(0);
        const ds = createDatasource();
        const cross = new CrossQuery({
          duckdb: conn,
          cache: { ttl: "1m" },
        });
        const source = usersSource(ds, { namespace: "pg" });

        await run(cross, source);
        at(59_000);
        await run(cross, source);

        expect(ds.stream).toHaveBeenCalledOnce();

        at(61_000);
        await run(cross, source);

        expect(ds.stream).toHaveBeenCalledTimes(2);

        await cross.close();
      } finally {
        vi.useRealTimers();
      }
    });

    describe("compress", () => {
      const countCheckpoints = async (
        conn: DuckDBConnection,
        params: {
          compress?: boolean;
          cached: boolean;
          storage?: ConstructorParameters<typeof CrossQuery>[0]["storage"];
        }
      ) => {
        const spy = vi.spyOn(conn, "runAndReadAll");
        try {
          const cross = new CrossQuery({
            duckdb: conn,
            ...(params.storage === undefined
              ? {}
              : { storage: params.storage }),
            ...(params.compress === undefined
              ? {}
              : { cache: { memory: { compress: params.compress } } }),
          });
          await run(
            cross,
            usersSource(
              createDatasource(),
              params.cached ? { namespace: "pg", ttl: "10m" } : undefined
            )
          );
          await cross.close();
          return spy.mock.calls.filter(([sql]) => sql.startsWith("CHECKPOINT"))
            .length;
        } finally {
          spy.mockRestore();
        }
      };

      it("checkpoints the cached tables in memory", async ({ conn }) => {
        await expect(
          countCheckpoints(conn, { compress: true, cached: true })
        ).resolves.toBe(1);
      });

      it("doesn't checkpoint by default", async ({ conn }) => {
        await expect(countCheckpoints(conn, { cached: true })).resolves.toBe(0);
        await expect(
          countCheckpoints(conn, { compress: false, cached: true })
        ).resolves.toBe(0);
      });

      it("doesn't checkpoint the sources without cache", async ({ conn }) => {
        await expect(
          countCheckpoints(conn, { compress: true, cached: false })
        ).resolves.toBe(0);
      });

      it("compresses the table in memory", async ({ conn }) => {
        const tableMemory = async () => {
          const reader = await conn.runAndReadAll(
            "SELECT coalesce(sum(memory_usage_bytes), 0)::DOUBLE AS bytes FROM duckdb_memory() WHERE tag = 'IN_MEMORY_TABLE'"
          );
          return Number(reader.getRowObjects()[0]?.bytes);
        };
        const ds = {
          queryBuilder: createDummyKyselyDb<{
            big: { id: number; grp: number };
          }>("postgresql"),
          stream: () =>
            (async function* big() {
              for (let id = 0; id < 300_000; id++) {
                yield { id, grp: id % 10 };
              }
            })(),
        } as unknown as DatasourceInterface & {
          queryBuilder: Kysely<{ big: { id: number; grp: number } }>;
        };
        const measure = async (compress: boolean) => {
          const cross = new CrossQuery({
            duckdb: conn,
            cache: { memory: { compress } },
          });
          const source = kyselySource(ds, {
            query: (qb) => qb.selectFrom("big").select(["id", "grp"]),
            schema: z.strictObject({ id: z.int32(), grp: z.int32() }),
            cache: { namespace: `pg-${String(compress)}`, ttl: "10m" },
          });
          await cross.queryOrThrow(
            cross.queryBuilder
              .with({ big: source })
              .sql(
                ({ ref }) =>
                  sql<{ n: number }>`SELECT 1 AS n FROM ${ref.big} LIMIT 1`
              )
          );
          const bytes = await tableMemory();
          await cross.close();
          return bytes;
        };

        const plain = await measure(false);
        const compressed = await measure(true);

        expect(compressed).toBeLessThan(plain / 2);
      });
    });

    describe("pruneInterval", () => {
      it("removes the expired tables without a call", async ({ conn }) => {
        const cross = new CrossQuery({
          duckdb: conn,
          cache: { ttl: "20ms", pruneInterval: "10ms" },
        });
        await run(cross, usersSource(createDatasource(), { namespace: "pg" }));

        expect(cross.cache.size()).toBe(1);

        await expect.poll(() => cross.cache.size(), { timeout: 2000 }).toBe(0);

        await cross.close();
      });

      it("keeps the tables when not set", async ({ conn }) => {
        const cross = new CrossQuery({ duckdb: conn, cache: { ttl: "10ms" } });
        await run(cross, usersSource(createDatasource(), { namespace: "pg" }));

        await setTimeout(60);

        expect(cross.cache.size()).toBe(1);

        await cross.close();
      });

      it("stops on close() and starts again with the next cached table", async ({
        conn,
      }) => {
        const cross = new CrossQuery({
          duckdb: conn,
          cache: { ttl: "20ms", pruneInterval: "10ms" },
        });
        const source = usersSource(createDatasource(), { namespace: "pg" });
        await run(cross, source);
        await cross.close();

        expect(cross.cache.size()).toBe(0);

        await run(cross, source);

        await expect.poll(() => cross.cache.size(), { timeout: 2000 }).toBe(0);

        await cross.close();
      });

      it("refuses an invalid interval", ({ conn: duckdb }) => {
        expect(
          () => new CrossQuery({ duckdb, cache: { pruneInterval: "0s" } })
        ).toThrow("Invalid cache pruneInterval");
        expect(
          () =>
            new CrossQuery({ duckdb, cache: { pruneInterval: "soon" as "1m" } })
        ).toThrow("Invalid cache pruneInterval");
      });
    });

    it("prefers the ttl of the source to the one of the CrossQuery", async ({
      conn,
    }) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        at(0);
        const ds = createDatasource();
        const cross = new CrossQuery({
          duckdb: conn,
          cache: { ttl: "1m" },
        });
        const source = usersSource(ds, { namespace: "pg", ttl: "10m" });

        await run(cross, source);
        at(5 * 60_000);
        await run(cross, source);

        expect(ds.stream).toHaveBeenCalledOnce();

        await cross.close();
      } finally {
        vi.useRealTimers();
      }
    });

    it("lets a call reload a table older than its ttl, and keeps it for its ttl", async ({
      conn,
    }) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        at(0);
        const ds = createDatasource();
        const cross = new CrossQuery({ duckdb: conn });
        const source = usersSource(ds, { namespace: "pg", ttl: "10m" });

        await run(cross, source);
        at(120_000);
        // 2 minutes old, fine for the source (10m) but not for this call
        const strict = await cross.query(
          cross.queryBuilder
            .with({ users: source })
            .cache({ ttl: "1m" })
            .sql(({ ref }) => sql`SELECT id FROM ${ref.users}`)
        );

        expect(strict.meta.getSpansByType("materialization")[0]?.origin).toBe(
          "cache-miss"
        );
        expect(ds.stream).toHaveBeenCalledTimes(2);

        // the table loaded by the call expires after the ttl of the call
        at(120_000 + 61_000);
        await run(cross, source);

        expect(ds.stream).toHaveBeenCalledTimes(3);

        await cross.close();
      } finally {
        vi.useRealTimers();
      }
    });

    it("can lengthen the ttl of a call over the one of the source", async ({
      conn,
    }) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        at(0);
        const ds = createDatasource();
        const cross = new CrossQuery({ duckdb: conn });
        const source = usersSource(ds, { namespace: "pg", ttl: "1m" });

        const statement = cross.queryBuilder
          .with({ users: source })
          .cache({ ttl: "1h" })
          .sql(({ ref }) => sql`SELECT id FROM ${ref.users}`);
        const first = await cross.query(statement);

        expect(first.error).toBeUndefined();

        at(30 * 60_000);
        const second = await cross.query(statement);

        expect(second.meta.getSpansByType("materialization")[0]?.origin).toBe(
          "cache-hit"
        );
        expect(ds.stream).toHaveBeenCalledOnce();

        await cross.close();
      } finally {
        vi.useRealTimers();
      }
    });

    it("applies to stream() and the exports", async ({ conn }) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        at(0);
        const ds = createDatasource();
        const cross = new CrossQuery({ duckdb: conn });
        const source = usersSource(ds, { namespace: "pg", ttl: "10m" });
        await run(cross, source);
        at(120_000);

        const rows: unknown[] = [];
        for await (const row of cross.stream(
          cross.queryBuilder
            .with({ users: source })
            .cache({ ttl: "1m" })
            .sql(({ ref }) => sql`SELECT id FROM ${ref.users}`)
        )) {
          rows.push(row);
        }

        expect(rows).toHaveLength(2);
        expect(ds.stream).toHaveBeenCalledTimes(2);

        await cross.close();
      } finally {
        vi.useRealTimers();
      }
    });

    it("doesn't touch the sources without cache", async ({ conn }) => {
      const ds = createDatasource();
      const cross = new CrossQuery({ duckdb: conn, cache: { ttl: "1m" } });
      const source = usersSource(ds);
      await run(cross, source);
      await run(cross, source);

      expect(ds.stream).toHaveBeenCalledTimes(2);
      expect(cross.cache.size()).toBe(0);
    });

    it("fails the call when no ttl is set anywhere", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const result = await run(
        cross,
        usersSource(createDatasource(), { namespace: "pg" })
      );

      expect(result.error?.code).toBe("QUERY_FAILED");
      expect(result.error?.message).toMatch(
        /No cache ttl for the namespace 'pg'/
      );

      // a call ttl is enough
      const withCallTtl = await cross.query(
        cross.queryBuilder
          .with({
            users: usersSource(createDatasource(), { namespace: "pg" }),
          })
          .cache({ ttl: "1m" })
          .sql(({ ref }) => sql`SELECT id FROM ${ref.users}`)
      );

      expect(withCallTtl.error).toBeUndefined();

      await cross.close();
    });

    it("validates the ttls", async ({ conn }) => {
      expect(() => new CrossQuery({ duckdb: conn, cache: { ttl: 0 } })).toThrow(
        "ttl"
      );

      const cross = new CrossQuery({ duckdb: conn });
      const withSources = cross.queryBuilder.with({
        users: usersSource(createDatasource(), {
          namespace: "pg",
          ttl: "1m",
        }),
      });

      // validated when the statement is built, not when it runs
      expect(() => withSources.cache({ ttl: "abc" as "1m" })).toThrow(
        /Invalid cache ttl 'abc'/
      );
      expect(() =>
        withSources
          .sql(({ ref }) => sql`SELECT id FROM ${ref.users}`)
          .cache({ ttl: "abc" as "1m" })
      ).toThrow(/Invalid cache ttl 'abc'/);
    });
  });

  it("validates the cache options", () => {
    const ds = createDatasource();

    expect(() => usersSource(ds, { namespace: "", ttl: "1s" })).toThrow(
      "namespace"
    );
    expect(() => usersSource(ds, { namespace: "pg", ttl: 0 })).toThrow("ttl");
  });
});

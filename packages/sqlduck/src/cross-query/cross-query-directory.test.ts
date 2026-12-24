import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import type { DatasourceInterface } from "@flowblade/core";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import { DuckdbConnectionManager } from "@flowblade/source-duckdb/connection-manager";
import { sql } from "@flowblade/sql-tag";
import type { Kysely } from "kysely";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  onTestFinished,
  vi,
} from "vitest";
import * as z from "zod";

import { createDummyKyselyDb } from "#tests/utils/create-dummy-kysely-db.ts";
import { createDuckTestIsolated } from "#tests/utils/duck-test.ts";

import { QueryExporter } from "../export/query-exporter.ts";
import { sqlduckDefaultLogtapeLogger } from "../logger/sqlduck-default-logtape-logger.ts";
import { cleanScratchDirectory } from "./clean-scratch-directory.ts";
import { CrossQuery } from "./cross-query.ts";
import { kyselySource } from "./kysely-source.ts";
import type { CrossQueryParams } from "./types.ts";

const it = createDuckTestIsolated();

/**
 * Like a filesystem that refuses to delete a file in use (ie: some network
 * drives), while `isInUse()` returns true.
 */
const refuseToDelete = (isInUse: () => boolean) => {
  const { rm } = fs;
  const spy = vi.spyOn(fs, "rm").mockImplementation(async (file, options) => {
    if (String(file).endsWith(".duckdb") && isInUse()) {
      throw Object.assign(new Error("EBUSY: resource busy or locked"), {
        code: "EBUSY",
      });
    }
    await rm(file, options);
  });
  onTestFinished(() => {
    spy.mockRestore();
  });
  return spy;
};

type PgDB = { user: { id: number; name: string } };
type Cache = NonNullable<Parameters<typeof kyselySource>[1]["cache"]>;

const createDatasource = (
  rows: () => AsyncGenerator = async function* rows() {
    yield { id: 1, name: "a" };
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

const createSource = (ds: ReturnType<typeof createDatasource>, cache?: Cache) =>
  kyselySource(ds, {
    query: (qb) => qb.selectFrom("user").select(["id", "name"]),
    schema: z.strictObject({ id: z.int32(), name: z.string() }),
    ...(cache === undefined ? {} : { cache }),
  });

/** A statement joining two sources, the first one can be cached. */
const createStatement = (
  cross: CrossQuery,
  options?: { cache?: Cache; ds?: ReturnType<typeof createDatasource> }
) => {
  const ds = options?.ds ?? createDatasource();
  return cross.queryBuilder
    .with({ users: createSource(ds, options?.cache), others: createSource(ds) })
    .sql(
      ({ ref }) => sql<{ total: number }>`
        SELECT count(*)::INTEGER AS total
        FROM ${ref.users} u JOIN ${ref.others} o ON o.id = u.id`
    );
};

const countAttached = async (conn: DuckDBConnection): Promise<number> => {
  const reader = await conn.runAndReadAll(
    "SELECT count(*)::INTEGER AS count FROM duckdb_databases() WHERE database_name LIKE 'crossquery%'"
  );
  return Number(reader.getRowObjectsJS()[0]?.count);
};

describe("CrossQuery with a storage directory", () => {
  let root: string;
  let directory: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "cross-query-directory-"));
    // created by the first call
    directory = path.join(root, "it's", "scratch");
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const createCross = (
    duckdb: CrossQueryParams["duckdb"],
    params?: Omit<CrossQueryParams, "duckdb" | "storage">
  ) => new CrossQuery({ duckdb, storage: { directory }, ...params });

  it("removes the databases of a call once it's done", async ({ conn }) => {
    const cross = createCross(conn, { concurrency: 2 });
    const { data, meta } = await cross.query(createStatement(cross));

    expect(data).toStrictEqual([{ total: 2 }]);
    expect(meta.getSpans().map(({ type }) => type)).toStrictEqual([
      "cross-query:attach",
      "materialization",
      "materialization",
      "sql",
      "cross-query:cleanup",
    ]);
    expect(meta.getSpansByType("cross-query:cleanup")).toMatchObject([
      { affectedRows: 2 },
    ]);
    await expect(countAttached(conn)).resolves.toBe(0);
    await expect(fs.readdir(directory)).resolves.toStrictEqual([]);
  });

  it("has no visible file while the tables are used", async ({ conn }) => {
    const cross = createCross(conn);
    const [files, attached] = await cross.withTables(
      { sources: { users: createSource(createDatasource()) } },
      async () => [await fs.readdir(directory), await countAttached(conn)]
    );

    expect(files).toStrictEqual([]);
    expect(attached).toBe(1);
    await expect(countAttached(conn)).resolves.toBe(0);
  });

  it("deletes the files once detached when they can't be before", async ({
    conn,
  }) => {
    let isInUse = true;
    refuseToDelete(() => isInUse);
    const cross = createCross(conn);
    const files = await cross.withTables(
      { sources: { users: createSource(createDatasource()) } },
      async () => {
        isInUse = false;
        return await fs.readdir(directory);
      }
    );

    expect(files).toStrictEqual([
      expect.stringMatching(/^crossquery_\d{8}T\d{6}_[\da-f-]{36}\.duckdb$/),
    ]);
    await expect(fs.readdir(directory)).resolves.toStrictEqual([]);
  });

  it("tries again on close to delete the files still in use", async ({
    conn,
  }) => {
    let refusals = Infinity;
    refuseToDelete(() => refusals-- > 0);
    const cross = createCross(conn);
    await cross.query(createStatement(cross));

    await expect(fs.readdir(directory)).resolves.toHaveLength(2);

    // two attempts for each file
    refusals = 4;
    await cross.close();

    await expect(fs.readdir(directory)).resolves.toStrictEqual([]);
  });

  it("gives up on close with a warning for a file that stays in use", async ({
    conn,
  }) => {
    const warn = vi
      .spyOn(sqlduckDefaultLogtapeLogger, "warn")
      .mockReturnValue(undefined);
    onTestFinished(() => {
      warn.mockRestore();
    });
    const mock = refuseToDelete(() => true);
    const cross = createCross(conn);
    await cross.withTables(
      { sources: { users: createSource(createDatasource()) } },
      async () => undefined
    );
    mock.mockClear();
    const start = Date.now();
    await cross.close();

    expect(Date.now() - start).toBeLessThan(3000);
    expect(
      mock.mock.calls.filter(([file]) => String(file).endsWith(".duckdb"))
    ).toHaveLength(6);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("could not delete"),
      expect.objectContaining({ count: 1 })
    );
    await expect(fs.readdir(directory)).resolves.toHaveLength(1);
  });

  it("deletes the file when the instance is closed first", async () => {
    let isInUse = true;
    refuseToDelete(() => isInUse);
    const instance = await DuckDBInstance.create();
    const conn = await instance.connect();
    const cross = createCross(conn);
    await cross.query(
      createStatement(cross, { cache: { namespace: "pg", ttl: "1m" } })
    );

    await expect(fs.readdir(directory)).resolves.toHaveLength(2);

    conn.closeSync();
    instance.closeSync();
    isInUse = false;
    await cross.close().catch(() => undefined);

    await expect(fs.readdir(directory)).resolves.toStrictEqual([]);
  });

  it("deletes what a crash left before its first load", async ({ conn }) => {
    const uuid = "0b5e1a52-7c1e-4c53-9f0a-3f6f4d1c2b7e";
    const old = [
      `crossquery_20260101T000000_${uuid}.duckdb.wal`,
      `crossquery_20260101T000000_${"k".repeat(25)}_${uuid}.duckdb`,
    ];
    const recent = `crossquery_20260102T000000_${uuid}.duckdb.wal`;
    await fs.mkdir(directory, { recursive: true });
    for (const name of [...old, recent, "customers.duckdb"]) {
      await fs.writeFile(path.join(directory, name), "");
    }
    const anHourAgo = new Date(Date.now() - 3_600_000);
    for (const name of [...old, "customers.duckdb"]) {
      await fs.utimes(path.join(directory, name), anHourAgo, anHourAgo);
    }
    const cross = createCross(conn);

    await expect(fs.readdir(directory)).resolves.toHaveLength(4);

    const { data } = await cross.query(createStatement(cross));
    await cross.close();

    expect(data).toStrictEqual([{ total: 2 }]);

    await vi.waitFor(async () => {
      const remaining = await fs.readdir(directory);

      expect(remaining.toSorted()).toStrictEqual([recent, "customers.duckdb"]);
    });
  });

  it("detaches on close the databases that couldn't be before", async ({
    conn,
  }) => {
    const warn = vi
      .spyOn(sqlduckDefaultLogtapeLogger, "warn")
      .mockReturnValue(undefined);
    const cross = createCross(conn);
    await cross.query(
      createStatement(cross, { cache: { namespace: "pg", ttl: "1m" } })
    );
    const connect = vi
      .spyOn(conn.instance, "connect")
      .mockRejectedValueOnce(new Error("no connection"));
    await cross.cache.clear();

    await expect(countAttached(conn)).resolves.toBe(1);
    expect(warn).toHaveBeenCalledOnce();

    await cross.close();

    await expect(countAttached(conn)).resolves.toBe(0);

    connect.mockRestore();
    warn.mockRestore();
  });

  it("doesn't wait for the cleanup, ie: a network drive that is stuck", async ({
    conn,
  }) => {
    const readdir = vi
      .spyOn(fs, "readdir")
      .mockReturnValue(Promise.withResolvers<never>().promise);
    onTestFinished(() => {
      readdir.mockRestore();
    });
    const cross = createCross(conn);
    const { data } = await cross.query(createStatement(cross));
    await cross.close();

    expect(readdir).toHaveBeenCalledOnce();
    expect(data).toStrictEqual([{ total: 2 }]);
  });

  it("waits for both deletions when one is refused", async ({ conn }) => {
    let pending = 0;
    const { rm } = fs;
    const spy = vi.spyOn(fs, "rm").mockImplementation(async (file, options) => {
      if (String(file).endsWith(".duckdb")) {
        throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      }
      pending += 1;
      await sleep(30);
      await rm(file, options);
      pending -= 1;
    });
    onTestFinished(() => {
      spy.mockRestore();
    });
    const cross = createCross(conn);
    const seen: number[] = [];
    const ds = createDatasource(async function* rows() {
      seen.push(pending);
      yield { id: 1, name: "a" };
    });
    await cross.withTables(
      { sources: { users: createSource(ds) } },
      async () => undefined
    );

    expect(seen).toStrictEqual([0]);
  });

  it("cleans the files older than `cleanOlderThan`", async ({ conn }) => {
    const name =
      "crossquery_20260101T000000_0b5e1a52-7c1e-4c53-9f0a-3f6f4d1c2b7e.duckdb.wal";
    const file = path.join(directory, name);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(file, "");
    const twoHoursAgo = new Date(Date.now() - 7_200_000);
    await fs.utimes(file, twoHoursAgo, twoHoursAgo);
    const run = async (cleanOlderThan: "1d" | "1h") => {
      const cross = new CrossQuery({
        duckdb: conn,
        storage: { directory, cleanOlderThan },
      });
      await cross.queryOrThrow(createStatement(cross));
      await cross.close();
    };

    const lstat = vi.spyOn(fs, "lstat");
    onTestFinished(() => {
      lstat.mockRestore();
    });
    await run("1d");
    await vi.waitFor(() => {
      expect(lstat).toHaveBeenCalledOnce();
    });
    await sleep(20);

    await expect(fs.readdir(directory)).resolves.toStrictEqual([name]);

    await run("1h");
    await vi.waitFor(async () => {
      await expect(fs.readdir(directory)).resolves.toStrictEqual([]);
    });

    expect(
      () =>
        new CrossQuery({
          duckdb: conn,
          storage: { directory, cleanOlderThan: "0s" },
        })
    ).toThrow("Invalid storage cleanOlderThan '0s', must be positive");
  });

  it("keeps a cached table in its own database until it's invalidated", async ({
    conn,
  }) => {
    const cross = createCross(conn);
    const ds = createDatasource();
    const statement = createStatement(cross, {
      ds,
      cache: { namespace: "pg", ttl: "1m", tags: ["users"] },
    });
    await cross.query(statement);

    await expect(countAttached(conn)).resolves.toBe(1);

    const { data, meta } = await cross.query(statement);

    expect(data).toStrictEqual([{ total: 2 }]);
    expect(
      meta.getSpansByType("materialization").map(({ origin }) => origin)
    ).toStrictEqual(["cache-hit", "loaded"]);
    expect(ds.stream).toHaveBeenCalledTimes(3);
    await expect(countAttached(conn)).resolves.toBe(1);

    cross.cache.invalidate({ tags: ["users"] });

    await expect.poll(() => countAttached(conn)).toBe(0);

    await cross.query(statement);
    await cross.close();

    await expect(countAttached(conn)).resolves.toBe(0);
    await expect(fs.readdir(directory)).resolves.toStrictEqual([]);
  });

  it("has the cache key in the names of a cached table", async ({ conn }) => {
    let isInUse = true;
    refuseToDelete(() => isInUse);
    const getNames = async (id: number) => {
      // ie: another container, with the same directory
      isInUse = true;
      const cross = createCross(conn);
      const { tables, files } = await cross.withTables(
        {
          sources: {
            users: kyselySource(createDatasource(), {
              query: (qb) =>
                qb
                  .selectFrom("user")
                  .select(["id", "name"])
                  .where("id", "=", id),
              schema: z.strictObject({ id: z.int32(), name: z.string() }),
              cache: { namespace: "pg", ttl: "1m" },
            }),
          },
        },
        async (context) => {
          return {
            tables: context.tables,
            files: await fs.readdir(directory),
          };
        }
      );
      isInUse = false;
      await cross.close();
      const { databaseName = "", tableName } = tables.users;
      const hashes = [databaseName, tableName, files[0] ?? ""].map(
        (name) => /_([\da-z]{25})_/.exec(name)?.[1]
      );
      return { hashes, databaseName, file: files[0] };
    };
    const first = await getNames(1);
    const same = await getNames(1);
    const other = await getNames(2);

    expect(first.hashes[0]).toMatch(/^[\da-z]{25}$/);
    expect(new Set(first.hashes).size).toBe(1);
    expect(same.hashes).toStrictEqual(first.hashes);
    expect(other.hashes).not.toStrictEqual(first.hashes);
    // two processes never open the same file, even for the same query
    expect(same.file).not.toBe(first.file);
    expect(same.databaseName).not.toBe(first.databaseName);
  });

  it("only attaches what it loads", async ({ conn }) => {
    const cross = createCross(conn);
    const statement = cross.queryBuilder
      .with({
        users: createSource(createDatasource(), { namespace: "a", ttl: "1m" }),
      })
      .sql(({ ref }) => sql`SELECT * FROM ${ref.users}`);
    await cross.query(statement);
    const { meta } = await cross.query(statement);

    expect(meta.getSpansByType("cross-query:attach")).toHaveLength(0);

    await cross.close();
  });

  it("removes everything when a source fails or the call is aborted", async ({
    conn,
  }) => {
    const cross = createCross(conn, { concurrency: 2 });
    const failing = createDatasource(async function* rows() {
      yield { id: 1, name: "a" };
      await Promise.resolve();
      throw new Error("source failed");
    });
    const failed = await cross.query(createStatement(cross, { ds: failing }));

    expect(failed.error?.message).toContain("source failed");

    const slow = createDatasource(async function* rows() {
      yield { id: 1, name: "a" };
      await sleep(200);
      yield { id: 2, name: "b" };
    });
    const aborted = await cross.query(createStatement(cross, { ds: slow }), {
      timeout: 50,
    });

    expect(aborted.error).toMatchObject({ code: "ABORTED" });

    await cross.close();

    await expect(countAttached(conn)).resolves.toBe(0);
    await expect(fs.readdir(directory)).resolves.toStrictEqual([]);
  });

  it.each([false, true])(
    "doesn't wait for the attach once aborted (dedupe: %s)",
    async (dedupeConcurrentLoads) => {
      const instance = await DuckDBInstance.create();
      const conn = await instance.connect();
      const cross = createCross(conn, { dedupeConcurrentLoads });
      const held = Promise.withResolvers<undefined>();
      // resolved from `conn`, which has its own object for the instance
      const connect = vi
        .spyOn(DuckDBInstance.prototype, "connect")
        .mockImplementationOnce(async function connectLater(
          this: DuckDBInstance
        ) {
          await held.promise;
          return await this.connect();
        });
      const pending = cross.query(createStatement(cross), { timeout: 50 });
      const first = await Promise.race([pending, sleep(3500, "stuck")]);

      expect(connect).toHaveBeenCalledOnce();

      held.resolve(undefined);
      connect.mockRestore();

      expect(first).toMatchObject({ error: { code: "ABORTED" } });

      await cross.close();

      await expect.poll(() => countAttached(conn)).toBe(0);
      await expect(fs.readdir(directory)).resolves.toStrictEqual([]);

      conn.closeSync();
      instance.closeSync();
    }
  );

  it("works in a transaction that writes to another database", async ({
    conn,
  }) => {
    const ds = new DuckdbDatasource({ connection: conn });
    const cross = createCross(ds, { concurrency: 2 });
    await conn.run("CREATE TABLE totals (total INTEGER)");
    const { data, error } = await ds.transaction(async (tx) => {
      await tx.queryOrThrow(sql`INSERT INTO totals VALUES (0)`);
      // read before the next loads: each table has its own database
      const first = await cross.queryOrThrow(createStatement(cross));
      const second = await cross.queryOrThrow(createStatement(cross));
      await tx.queryOrThrow(
        sql`INSERT INTO totals VALUES (${first.data[0]?.total ?? -1}), (${second.data[0]?.total ?? -1})`
      );
      return "done";
    });

    expect(error).toBeUndefined();
    expect(data).toBe("done");
    await expect(
      ds.queryOrThrow(sql`SELECT total FROM totals ORDER BY 1`)
    ).resolves.toMatchObject({
      data: [{ total: 0 }, { total: 2 }, { total: 2 }],
    });
    await expect(countAttached(conn)).resolves.toBe(0);
  });

  it("keeps a transaction active while the rows come", async ({ conn }) => {
    // shorter than the load, but much longer than the wait for a row: the CI
    // can be slow
    const ds = new DuckdbDatasource({ connection: conn, idleTimeoutMs: 1000 });
    const cross = createCross(ds);
    const slow = createDatasource(async function* rows() {
      for (let id = 1; id <= 8; id++) {
        await sleep(150);
        yield { id, name: "a" };
      }
    });
    const { data, error } = await ds.transaction(
      async () =>
        await cross.queryOrThrow(
          cross.queryBuilder.with({ users: createSource(slow) }).sql(
            ({ ref }) =>
              sql<{
                total: number;
              }>`SELECT count(*)::INTEGER AS total FROM ${ref.users}`
          )
        )
    );

    expect(error).toBeUndefined();
    expect(data?.data).toStrictEqual([{ total: 8 }]);
  });

  it("ends a transaction whose source stays silent", async ({ conn }) => {
    const ds = new DuckdbDatasource({ connection: conn, idleTimeoutMs: 100 });
    const cross = createCross(ds);
    const silent = createDatasource(async function* rows() {
      await sleep(4000, undefined, { ref: false });
      yield { id: 1, name: "a" };
    });
    const start = Date.now();
    const { error } = await ds.transaction(
      async () =>
        await cross.queryOrThrow(createStatement(cross, { ds: silent }))
    );

    expect(error?.message).toContain("without running anything");
    expect(Date.now() - start).toBeLessThan(3000);
    await expect.poll(() => countAttached(conn)).toBe(0);
  });

  it.each(["memory", "directory"] as const)(
    "doesn't commit a transaction whose load fails, even ignored (%s)",
    async (storage) => {
      const instance = await DuckDBInstance.create();
      const conn = await instance.connect();
      await conn.run("CREATE TABLE totals AS SELECT 1 AS total");
      const ds = new DuckdbDatasource({ connection: conn });
      const cross = new CrossQuery({
        duckdb: ds,
        storage: storage === "memory" ? "memory" : { directory },
      });
      const failing = createDatasource(async function* rows() {
        yield await Promise.reject(new Error("source failed"));
      });
      const { error } = await ds.transaction(async (tx) => {
        await tx.queryOrThrow(sql`DELETE FROM totals`);
        await cross.query(createStatement(cross, { ds: failing }));
      });

      expect(error?.message).toContain("can't be committed");
      await expect(
        ds.queryOrThrow(sql`SELECT total FROM totals`)
      ).resolves.toMatchObject({ data: [{ total: 1 }] });

      conn.closeSync();
      instance.closeSync();
    }
  );

  it("doesn't commit a transaction whose database can't be created", async () => {
    const file = path.join(root, "file");
    await fs.writeFile(file, "");
    const instance = await DuckDBInstance.create();
    const conn = await instance.connect();
    await conn.run("CREATE TABLE totals AS SELECT 1 AS total");
    const ds = new DuckdbDatasource({ connection: conn });
    const cross = new CrossQuery({
      duckdb: ds,
      storage: { directory: file },
    });
    const { error } = await ds.transaction(async (tx) => {
      await tx.queryOrThrow(sql`DELETE FROM totals`);
      await cross.query(createStatement(cross));
    });

    expect(error?.message).toContain("can't be committed");
    await expect(
      ds.queryOrThrow(sql`SELECT total FROM totals`)
    ).resolves.toMatchObject({ data: [{ total: 1 }] });

    conn.closeSync();
    instance.closeSync();
  });

  it("stops the loads of an aborted transaction", async ({ conn }) => {
    const ds = new DuckdbDatasource({ connection: conn });
    const cross = createCross(ds);
    let count = 0;
    const endless = createDatasource(async function* rows() {
      for (; count < 500; count++) {
        await sleep(10);
        yield { id: count, name: "a" };
      }
    });
    const { error } = await ds.transaction(
      async () =>
        await cross.queryOrThrow(createStatement(cross, { ds: endless })),
      { signal: AbortSignal.timeout(100) }
    );

    expect(error).toMatchObject({ code: "ABORTED" });
    expect(count).toBeLessThan(100);
    await expect.poll(() => countAttached(conn)).toBe(0);
  });

  it("works after a BEGIN query", async ({ conn }) => {
    const cross = createCross(conn, { concurrency: 2 });
    await conn.run("CREATE TABLE totals (total INTEGER)");
    await conn.run("BEGIN");
    await conn.run("INSERT INTO totals VALUES (1)");
    const { data, error } = await cross.query(createStatement(cross));
    await conn.run("INSERT INTO totals VALUES (2)");
    await conn.run("COMMIT");
    const reader = await conn.runAndReadAll(
      "SELECT count(*)::INTEGER AS count FROM totals"
    );

    expect(error).toBeUndefined();
    expect(data).toStrictEqual([{ total: 2 }]);
    expect(reader.getRowObjectsJS()).toStrictEqual([{ count: 2 }]);
    await expect(countAttached(conn)).resolves.toBe(0);
  });

  it("works on a read-only instance", async () => {
    const file = path.join(root, "main.duckdb");
    const writer = await DuckDBInstance.create(file);
    const writing = await writer.connect();
    await writing.run("CREATE TABLE country AS SELECT 1 AS id");
    writing.closeSync();
    writer.closeSync();
    const instance = await DuckDBInstance.create(file, {
      access_mode: "READ_ONLY",
    });
    const conn = await instance.connect();
    const cross = createCross(conn);
    const { data, error } = await cross.query(createStatement(cross));

    expect(error).toBeUndefined();
    expect(data).toStrictEqual([{ total: 2 }]);

    conn.closeSync();
    instance.closeSync();
  });

  it("deletes the file left by a failed checkpoint", async ({ conn }) => {
    const run = vi.spyOn(DuckDBConnection.prototype, "run");
    const cross = createCross(conn);
    const files = await cross.withTables(
      { sources: { users: createSource(createDatasource()) } },
      async () => {
        const attach = run.mock.calls
          .map(([query]) => query)
          .find((query) => query.startsWith("ATTACH"));
        const name = /crossquery_\w+-[\w-]+\.duckdb/.exec(attach ?? "")?.[0];
        // what DuckDB leaves when the disk is full
        await fs.writeFile(path.join(directory, `${name}.wal`), "");
        return await fs.readdir(directory);
      }
    );
    run.mockRestore();

    expect(files).toStrictEqual([
      expect.stringMatching(/^crossquery_.+\.duckdb\.wal$/),
    ]);
    await expect(fs.readdir(directory)).resolves.toStrictEqual([]);
  });

  it("works for streams and exports", async ({ conn }) => {
    const ds = new DuckdbDatasource({ connection: conn });
    const cross = createCross(ds);
    const rows: unknown[] = [];
    for await (const row of cross.stream(createStatement(cross))) {
      rows.push(row);
    }

    expect(rows).toStrictEqual([{ total: 2 }]);

    const file = path.join(root, "totals.csv");
    await new QueryExporter({ datasource: ds }).toFile({
      source: createStatement(cross),
      format: { type: "csv" },
      file,
    });

    await expect(fs.readFile(file, "utf8")).resolves.toBe("total\n2\n");
    await expect(countAttached(conn)).resolves.toBe(0);
  });

  it("works with the concurrent calls of a manager", async ({ conn }) => {
    const manager = new DuckdbConnectionManager({
      instance: conn.instance,
      maxConnections: 2,
    });
    const cross = createCross(new DuckdbDatasource({ connection: manager }), {
      concurrency: 2,
      dedupeConcurrentLoads: true,
    });
    const ds = createDatasource();
    const results = await Promise.all(
      Array.from(
        { length: 12 },
        async (_, index) =>
          await cross.query(
            createStatement(
              cross,
              index % 2 === 0
                ? { ds }
                : { ds, cache: { namespace: "pg", ttl: "1m" } }
            )
          )
      )
    );

    expect(results.map(({ data }) => data)).toStrictEqual(
      Array.from({ length: 12 }, () => [{ total: 2 }])
    );

    await cross.close();
    await manager.close();

    await expect(countAttached(conn)).resolves.toBe(0);
    await expect(fs.readdir(directory)).resolves.toStrictEqual([]);
  });

  it("fails with a clear error when the directory can't be used", async ({
    conn,
  }) => {
    expect(
      () => new CrossQuery({ duckdb: conn, storage: { directory: " " } })
    ).toThrow("The storage directory must be a non empty string");

    const file = path.join(root, "file");
    await fs.writeFile(file, "");
    const warn = vi.spyOn(sqlduckDefaultLogtapeLogger, "warn");
    const cross = new CrossQuery({
      duckdb: conn,
      storage: { directory: file },
    });
    const { error } = await cross.query(createStatement(cross));

    expect(error?.message).toContain("must be a directory");
    // nothing to delete
    expect(warn).not.toHaveBeenCalled();

    warn.mockRestore();

    await expect(countAttached(conn)).resolves.toBe(0);
  });

  it("refuses the removed `{ file }` storage", ({ conn }) => {
    const storage = { file: "/data/scratch.duckdb" } as never;

    expect(() => new CrossQuery({ duckdb: conn, storage })).toThrow(
      "{ file } was removed: use { directory }"
    );
  });

  /** Hold a database in another process, see the script. */
  const holdDatabase = async () => {
    const script = fileURLToPath(
      new URL("../../tests/utils/hold-database.ts", import.meta.url)
    );
    const child = spawn(process.execPath, [script, directory], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const exited = once(child, "exit");
    const kill = async () => {
      child.kill("SIGKILL");
      await exited;
    };
    // also when the test times out
    onTestFinished(kill);
    const [output] = (await Promise.race([
      once(child.stdout, "data"),
      exited,
    ])) as unknown[];

    expect(String(output)).toContain("ready");

    return { kill };
  };

  it("leaves nothing when the process is killed", async () => {
    const { kill } = await holdDatabase();

    await expect(fs.readdir(directory)).resolves.toStrictEqual([]);

    await kill();

    await expect(fs.readdir(directory)).resolves.toStrictEqual([]);
  });

  it("isn't disturbed by a cleanup during its loads", async ({ conn }) => {
    const rows = 20_000;
    const ds = createDatasource(async function* many() {
      for (let id = 0; id < rows; id++) {
        yield { id, name: `name ${id}` };
      }
    });
    const cross = createCross(conn, { concurrency: 2 });
    const done = new AbortController();
    const deleted: string[] = [];
    const clean = async () => {
      while (!done.signal.aborted) {
        const result = await cleanScratchDirectory(directory);
        deleted.push(...result.deleted);
        await sleep(0);
      }
    };
    const query = async () => {
      try {
        const results = [];
        for (let i = 0; i < 5; i++) {
          results.push(await cross.query(createStatement(cross, { ds })));
        }
        return results;
      } finally {
        done.abort();
      }
    };
    const [results] = await Promise.all([query(), clean()]);

    expect(deleted).toStrictEqual([]);

    for (const { data, error } of results) {
      expect(error).toBeUndefined();
      expect(data).toStrictEqual([{ total: rows }]);
    }
  });

  it("is closed by `await using`", async ({ conn }) => {
    {
      await using cross = createCross(conn);
      await cross.query(
        createStatement(cross, { cache: { namespace: "pg", ttl: "1m" } })
      );

      await expect(countAttached(conn)).resolves.toBe(1);
    }

    await expect(countAttached(conn)).resolves.toBe(0);
  });
});

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { type DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import type { DatasourceInterface } from "@flowblade/core";
import {
  DuckdbConnectionManager,
  DuckdbDatasource,
} from "@flowblade/source-duckdb";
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
import { CrossQuery } from "./cross-query.ts";
import { kyselySource } from "./kysely-source.ts";
import type { CrossQueryParams } from "./types.ts";

const it = createDuckTestIsolated();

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
    root = await mkdtemp(path.join(os.tmpdir(), "cross-query-directory-"));
    // created by the first call
    directory = path.join(root, "it's", "scratch");
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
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
    await expect(readdir(directory)).resolves.toStrictEqual([]);
  });

  it.skipIf(process.platform === "win32")(
    "has no visible file while the tables are used",
    async ({ conn }) => {
      const cross = createCross(conn);
      const [files, attached] = await cross.withTables(
        { sources: { users: createSource(createDatasource()) } },
        async () => [await readdir(directory), await countAttached(conn)]
      );

      expect(files).toStrictEqual([]);
      expect(attached).toBe(1);
      await expect(countAttached(conn)).resolves.toBe(0);
    }
  );

  it("deletes the files once detached when they can't be before (Windows)", async ({
    conn,
  }) => {
    const platform = vi
      .spyOn(process, "platform", "get")
      .mockReturnValue("win32");
    try {
      const cross = createCross(conn);
      const files = await cross.withTables(
        { sources: { users: createSource(createDatasource()) } },
        async () => await readdir(directory)
      );

      expect(files).toStrictEqual([
        expect.stringMatching(/^crossquery_\d{8}T\d{6}_[\da-f-]{36}\.duckdb$/),
      ]);
      await expect(readdir(directory)).resolves.toStrictEqual([]);
    } finally {
      platform.mockRestore();
    }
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
    await expect(readdir(directory)).resolves.toStrictEqual([]);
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
    await expect(readdir(directory)).resolves.toStrictEqual([]);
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
      await expect(readdir(directory)).resolves.toStrictEqual([]);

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

    await expect(readFile(file, "utf8")).resolves.toBe("total\n2\n");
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
    await expect(readdir(directory)).resolves.toStrictEqual([]);
  });

  it("fails with a clear error when the directory can't be used", async ({
    conn,
  }) => {
    expect(
      () => new CrossQuery({ duckdb: conn, storage: { directory: " " } })
    ).toThrow("The storage directory must be a non empty string");

    const file = path.join(root, "file");
    await writeFile(file, "");
    const cross = new CrossQuery({
      duckdb: conn,
      storage: { directory: file },
    });
    const { error } = await cross.query(createStatement(cross));

    expect(error?.message).toContain("must be a directory");
    await expect(countAttached(conn)).resolves.toBe(0);
  });

  it.skipIf(process.platform === "win32")(
    "leaves nothing when the process is killed",
    async () => {
      const script = path.join(root, "child.mjs");
      const module = JSON.stringify(import.meta.resolve("@duckdb/node-api"));
      const scratch = JSON.stringify(
        new URL("scratch-databases.ts", import.meta.url).href
      );
      await writeFile(
        script,
        `import { DuckDBInstance } from ${module};
import { ScratchDatabases } from ${scratch};
const ignore = () => {};
const instance = await DuckDBInstance.create();
const scratch = new ScratchDatabases({
  directory: ${JSON.stringify(directory)},
  logger: { debug: ignore, warn: ignore, warning: ignore },
});
const name = scratch.createName();
await scratch.attach(name, instance);
const conn = await instance.connect();
await conn.run("CREATE TABLE " + name + ".t AS SELECT range AS id FROM range(1000000)");
await conn.run("CHECKPOINT " + name);
console.log("ready");
setInterval(ignore, 1000);`
      );
      const child = spawn(process.execPath, [script], {
        stdio: ["ignore", "pipe", "inherit"],
      });
      const exited = once(child, "exit");
      // also when the test times out
      onTestFinished(async () => {
        child.kill("SIGKILL");
        await exited;
      });
      const [output] = (await Promise.race([
        once(child.stdout, "data"),
        exited,
      ])) as unknown[];

      expect(String(output)).toContain("ready");

      child.kill("SIGKILL");
      await exited;

      await expect(readdir(directory)).resolves.toStrictEqual([]);
    }
  );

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

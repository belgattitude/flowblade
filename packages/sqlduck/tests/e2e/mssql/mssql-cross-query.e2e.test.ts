import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import path from "node:path";

import { DuckDBInstance } from "@duckdb/node-api";
import type { DuckDBConnection } from "@duckdb/node-api";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import type { KyselyDatasource } from "@flowblade/source-kysely";
import { sql } from "@flowblade/sql-tag";
import isInCi from "is-in-ci";
import { beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as z from "zod";

import { openDuckdbTestMemoryDb } from "#tests/utils/create-duckdb-test-memory-db.ts";
import { testTempDir } from "#tests/utils/get-test-temp-dir.ts";

import { CrossQuery, kyselySource } from "../../../src/cross-query/index.ts";
import { QueryExporter } from "../../../src/export/query-exporter.ts";
import { DuckMemory } from "../../../src/helpers/duck-memory.ts";
import { createMssqlDatasource } from "./create-mssql-datasource.ts";
import { type mssqlE2eDb, testDataCount } from "./get-mssql-e2e-migrations.ts";

describe("MSSQL CrossQuery e2e tests", () => {
  let mssqlDs: KyselyDatasource<mssqlE2eDb>;
  let duckConn: DuckDBConnection;
  let memory: DuckMemory;
  let directory: string;

  beforeAll(async () => {
    mssqlDs = createMssqlDatasource<mssqlE2eDb>(inject("mssql"));
    const duckDb = await openDuckdbTestMemoryDb({
      max_memory: isInCi ? "128M" : "256M",
      threads: 1,
    });
    ({ conn: duckConn } = duckDb);
    memory = new DuckMemory(duckConn);
    directory = await mkdtemp(path.join(testTempDir, "cross-query-"));

    return async () => {
      duckDb.close();
      await mssqlDs.getConnection().destroy();
      await rm(directory, { recursive: true, force: true });
    };
  });

  const createSources = () => {
    return {
      names: kyselySource(mssqlDs, {
        query: (qb) =>
          qb.selectFrom("TestTable as t").select(["t.id", "t.name"]),
        schema: z.strictObject({ id: z.int32(), name: z.string() }),
      }),
      decimals: kyselySource(mssqlDs, {
        query: (qb) =>
          qb.selectFrom("TestTable as t").select(["t.id", "t.decimal_18_3"]),
        schema: z.strictObject({
          id: z.int32(),
          decimal_18_3: z.float32().meta({ multipleOf: 0.001 }),
        }),
      }),
    };
  };

  const joinCount = async (cross: CrossQuery, signal?: AbortSignal) =>
    await cross.query(
      cross.queryBuilder.with(createSources()).sql(
        ({ ref }) => sql<{ n: number }>`
          SELECT CAST(count(*) AS INTEGER) AS n
          FROM ${ref.names} a JOIN ${ref.decimals} b ON a.id = b.id`
      ),
      signal === undefined ? {} : { signal }
    );

  const getMaterializedTables = async (conn: DuckDBConnection) => {
    const reader = await conn.runAndReadAll(
      "SELECT database_name, table_name FROM duckdb_tables() WHERE table_name LIKE '\\_mat\\_%' ESCAPE '\\'"
    );
    return reader.getRowObjectsJS();
  };

  const getTableMemoryBytes = async (): Promise<bigint> => {
    const rows = await memory.getAll();
    return rows
      .filter(({ tag }) => tag === "IN_MEMORY_TABLE" || tag === "BASE_TABLE")
      .reduce((total, row) => total + row.memory_usage_bytes, 0n);
  };

  it("drops the in-memory tables and releases the memory", async () => {
    const cross = new CrossQuery({ duckdb: duckConn });
    // warms up the allocators and the lazily created structures
    await joinCount(cross);
    const baseline = await getTableMemoryBytes();

    let during = 0n;
    const data = await cross.withTables(
      { sources: createSources() },
      async ({ dsDuck, ref }) => {
        during = await getTableMemoryBytes();
        const { data: rows } = await dsDuck.queryOrThrow(sql<{ n: number }>`
          SELECT CAST(count(*) AS INTEGER) AS n
          FROM ${ref.names} a JOIN ${ref.decimals} b ON a.id = b.id`);
        return rows;
      }
    );

    expect(data).toStrictEqual([{ n: testDataCount }]);
    // the measure sees the materialized tables...
    expect(during).toBeGreaterThan(baseline);
    // ...and no table is left, nor their memory
    await expect(getMaterializedTables(duckConn)).resolves.toStrictEqual([]);
    await expect(getTableMemoryBytes()).resolves.toBeLessThanOrEqual(baseline);
  });

  it("does not leak memory or tables over repeated runs", async () => {
    const cross = new CrossQuery({ duckdb: duckConn });
    await joinCount(cross);
    const baseline = await getTableMemoryBytes();

    for (let i = 0; i < 5; i++) {
      const result = await joinCount(cross);

      expect(result.error).toBeUndefined();
    }

    await expect(getMaterializedTables(duckConn)).resolves.toStrictEqual([]);
    await expect(getTableMemoryBytes()).resolves.toBeLessThanOrEqual(baseline);
  });

  it("drops the tables of the file when the query is aborted", async () => {
    const file = path.join(directory, "aborted.duckdb");
    const cross = new CrossQuery({
      duckdb: duckConn,
      storage: { file },
    });

    const result = await joinCount(
      cross,
      AbortSignal.abort(new Error("client left"))
    );

    expect(result.error?.code).toBe("ABORTED");
    await expect(getMaterializedTables(duckConn)).resolves.toStrictEqual([]);

    await cross.close();
  });

  describe("dedupeConcurrentLoads with a concurrency of 4", () => {
    const calls = 4;

    /** Four different queries: every one is loaded by each call. */
    const createFourSources = () => {
      const idsFrom = (minId: number) =>
        kyselySource(mssqlDs, {
          query: (qb) =>
            qb
              .selectFrom("TestTable as t")
              .select(["t.id"])
              .where("t.id", ">=", minId),
          schema: z.strictObject({ id: z.int32() }),
        });
      return { ...createSources(), all: idsFrom(0), others: idsFrom(-1) };
    };

    /** Count the queries streamed from mssql, and how many at a time. */
    const watchStreams = () => {
      const original = mssqlDs.stream.bind(mssqlDs);
      const counts = { total: 0, active: 0, maxActive: 0 };
      const spy = vi
        .spyOn(mssqlDs, "stream")
        .mockImplementation(async function* watched(...args) {
          counts.total++;
          counts.active++;
          counts.maxActive = Math.max(counts.maxActive, counts.active);
          try {
            yield* original(...args);
          } finally {
            counts.active--;
          }
        } as typeof original);
      return { counts, restore: () => spy.mockRestore() };
    };

    const runConcurrently = async (cross: CrossQuery) =>
      await Promise.all(
        Array.from(
          { length: calls },
          async () =>
            await cross.query(
              cross.queryBuilder.with(createFourSources()).sql(
                ({ ref }) => sql<{ n: number }>`
                  SELECT CAST(count(*) AS INTEGER) AS n
                  FROM ${ref.names} a
                  JOIN ${ref.decimals} b ON a.id = b.id
                  JOIN ${ref.all} c ON a.id = c.id
                  JOIN ${ref.others} d ON a.id = d.id`
              )
            )
        )
      );

    it.each([
      { dedupeConcurrentLoads: true, queries: 4, deduped: 12 },
      { dedupeConcurrentLoads: false, queries: 16, deduped: 0 },
    ])(
      "4 calls of 4 sources run $queries queries when dedupe is $dedupeConcurrentLoads",
      async ({ dedupeConcurrentLoads, queries, deduped }) => {
        const cross = new CrossQuery({
          duckdb: duckConn,
          concurrency: 4,
          dedupeConcurrentLoads,
        });
        const { counts, restore } = watchStreams();
        try {
          const results = await runConcurrently(cross);

          expect(results.map((r) => r.error)).toStrictEqual(
            Array.from({ length: calls }, () => undefined)
          );
          // every call gets all the rows
          expect(results.map((r) => r.data)).toStrictEqual(
            Array.from({ length: calls }, () => [{ n: testDataCount }])
          );
          expect(counts.total).toBe(queries);
          // the sources really load at the same time
          expect(counts.maxActive).toBeGreaterThanOrEqual(4);

          const origins = results
            .flatMap((r) => r.meta.getSpansByType("materialization"))
            .map((span) => span.origin);

          expect(origins).toHaveLength(16);
          expect(origins.filter((o) => o === "deduped")).toHaveLength(deduped);
          expect(origins.filter((o) => o === "loaded")).toHaveLength(queries);
        } finally {
          restore();
          await cross.close();
        }

        await expect(getMaterializedTables(duckConn)).resolves.toStrictEqual(
          []
        );
      }
    );

    it("loads the same query under several aliases of a call once", async () => {
      const cross = new CrossQuery({
        duckdb: duckConn,
        concurrency: 4,
        dedupeConcurrentLoads: true,
      });
      const { counts, restore } = watchStreams();
      try {
        const names = () => createSources().names;
        const result = await cross.query(
          cross.queryBuilder
            .with({ a: names(), b: names(), c: names(), d: names() })
            .sql(
              ({ ref }) => sql<{ n: number }>`
                SELECT CAST(count(*) AS INTEGER) AS n
                FROM ${ref.a} a
                JOIN ${ref.b} b ON a.id = b.id
                JOIN ${ref.c} c ON a.id = c.id
                JOIN ${ref.d} d ON a.id = d.id`
            )
        );

        expect(result.data).toStrictEqual([{ n: testDataCount }]);
        expect(counts.total).toBe(1);
      } finally {
        restore();
        await cross.close();
      }

      await expect(getMaterializedTables(duckConn)).resolves.toStrictEqual([]);
    });
  });

  describe("exports", () => {
    // duckConn is set once the tests start
    const createExporter = () =>
      new QueryExporter({
        datasource: new DuckdbDatasource({ connection: duckConn }),
      });
    const joined = (cross: CrossQuery) =>
      cross.queryBuilder.with(createSources()).sql(
        ({ ref }) => sql`
      SELECT a.id, a.name, b.decimal_18_3
      FROM ${ref.names} a JOIN ${ref.decimals} b ON a.id = b.id
      ORDER BY a.id`
      );

    it("exports the join to a file and drops the tables", async () => {
      const cross = new CrossQuery({ duckdb: duckConn });
      const out = path.join(directory, "joined.parquet");

      const exported = await createExporter().toFile({
        source: joined(cross),
        format: { type: "parquet" },
        file: out,
      });

      expect(exported.rowCount).toBe(testDataCount);
      expect(existsSync(out)).toBe(true);

      // the file is readable and has every row
      const reader = await duckConn.runAndReadAll(
        `SELECT count(*) AS count FROM read_parquet('${out}')`
      );

      expect(Number(reader.getRowObjectsJS()[0]?.count)).toBe(testDataCount);
      await expect(getMaterializedTables(duckConn)).resolves.toStrictEqual([]);
    });

    it("exports the join to a response and drops the tables", async () => {
      const cross = new CrossQuery({ duckdb: duckConn });
      const responseDir = await mkdtemp(path.join(directory, "response-"));

      const response = await createExporter().toResponse({
        source: joined(cross),
        format: { type: "csv", header: true },
        filename: "joined.csv",
        directory: responseDir,
      });

      // dropped as soon as the export is done, before the body is read
      await expect(getMaterializedTables(duckConn)).resolves.toStrictEqual([]);

      const body = await response.text();
      const lines = body.trim().split("\n");

      expect(lines[0]).toBe("id,name,decimal_18_3");
      expect(lines).toHaveLength(testDataCount + 1);

      // the temporary file is removed once the body is read
      await vi.waitFor(async () => {
        await expect(readdir(responseDir)).resolves.toStrictEqual([]);
      });
    });

    it("writes no file and drops the tables when aborted", async () => {
      const cross = new CrossQuery({
        duckdb: duckConn,
        storage: { file: path.join(directory, "export-aborted.duckdb") },
      });
      const out = path.join(directory, "aborted.csv");
      const reason = new Error("client left");

      const error = await createExporter()
        .toFile({
          source: joined(cross),
          format: { type: "csv" },
          file: out,
          signal: AbortSignal.abort(reason),
        })
        .catch((error_: unknown) => error_);

      // an export given an aborted signal throws the reason (QueryExporter)
      expect(error).toBe(reason);
      expect(existsSync(out)).toBe(false);
      await expect(getMaterializedTables(duckConn)).resolves.toStrictEqual([]);

      await cross.close();
    });
  });

  describe("file storage", () => {
    const file = () => path.join(directory, "scratch.duckdb");
    const countTablesInFile = async () => {
      // opened by another instance: what is read has really been persisted
      const instance = await DuckDBInstance.create(file(), {
        access_mode: "READ_ONLY",
      });
      try {
        const conn = await instance.connect();
        const reader = await conn.runAndReadAll(
          "SELECT count(*) AS count FROM duckdb_tables()"
        );
        return Number(reader.getRowObjectsJS()[0]?.count);
      } finally {
        instance.closeSync();
      }
    };

    it("drops the file tables, detaches the file and leaves no wal", async () => {
      const cross = new CrossQuery({
        duckdb: duckConn,
        storage: { file: file() },
      });

      let database: string | undefined;
      const data = await cross.withTables(
        { sources: createSources() },
        async ({ dsDuck, ref, tables }) => {
          database = tables.names.databaseName;
          // the tables are really in the file
          const inFile = await getMaterializedTables(duckConn);

          expect(inFile.map((row) => row.database_name)).toStrictEqual([
            database,
            database,
          ]);

          const { data: rows } = await dsDuck.queryOrThrow(sql<{ n: number }>`
            SELECT CAST(count(*) AS INTEGER) AS n
            FROM ${ref.names} a JOIN ${ref.decimals} b ON a.id = b.id`);
          return rows;
        }
      );

      expect(data).toStrictEqual([{ n: testDataCount }]);
      await expect(getMaterializedTables(duckConn)).resolves.toStrictEqual([]);

      await cross.close();
      const attached = await duckConn.runAndReadAll(
        `SELECT count(*) AS count FROM duckdb_databases() WHERE database_name = '${database}'`
      );

      expect(Number(attached.getRowObjectsJS()[0]?.count)).toBe(0);

      // the file is kept (close only detaches it) without any table or wal
      expect(existsSync(file())).toBe(true);
      expect(existsSync(`${file()}.wal`)).toBe(false);
      await expect(countTablesInFile()).resolves.toBe(0);
    });
  });
});

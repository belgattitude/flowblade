import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";

import { DuckDBInstance } from "@duckdb/node-api";
import type { DuckDBConnection } from "@duckdb/node-api";
import type { KyselyDatasource } from "@flowblade/source-kysely";
import { sql } from "@flowblade/sql-tag";
import isInCi from "is-in-ci";
import { beforeAll, describe, expect, inject, it } from "vitest";
import * as z from "zod";

import { openDuckdbTestMemoryDb } from "#tests/utils/create-duckdb-test-memory-db.ts";
import { testTempDir } from "#tests/utils/get-test-temp-dir.ts";

import {
  CrossDatabase,
  kyselySource,
} from "../../../src/cross-database/index.ts";
import { DuckMemory } from "../../../src/helpers/duck-memory.ts";
import { createMssqlDatasource } from "./create-mssql-datasource.ts";
import { type mssqlE2eDb, testDataCount } from "./get-mssql-e2e-migrations.ts";

describe("MSSQL CrossDatabase e2e tests", () => {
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
    directory = await mkdtemp(path.join(testTempDir, "cross-database-"));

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

  const joinCount = async (cross: CrossDatabase, signal?: AbortSignal) =>
    await cross.query({
      sources: createSources(),
      query: ({ dsDuck, ref }) =>
        dsDuck.query(sql<{ n: number }>`
          SELECT CAST(count(*) AS INTEGER) AS n
          FROM ${ref.names} a JOIN ${ref.decimals} b ON a.id = b.id`),
      ...(signal === undefined ? {} : { signal }),
    });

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
    const cross = new CrossDatabase({ duckdb: duckConn });
    // warms up the allocators and the lazily created structures
    await joinCount(cross);
    const baseline = await getTableMemoryBytes();

    let during = 0n;
    const result = await cross.query({
      sources: createSources(),
      query: async ({ dsDuck, ref }) => {
        during = await getTableMemoryBytes();
        return await dsDuck.query(sql<{ n: number }>`
          SELECT CAST(count(*) AS INTEGER) AS n
          FROM ${ref.names} a JOIN ${ref.decimals} b ON a.id = b.id`);
      },
    });

    expect(result.error).toBeUndefined();
    expect(result.data).toStrictEqual([{ n: testDataCount }]);
    // the measure sees the materialized tables...
    expect(during).toBeGreaterThan(baseline);
    // ...and no table is left, nor their memory
    await expect(getMaterializedTables(duckConn)).resolves.toStrictEqual([]);
    await expect(getTableMemoryBytes()).resolves.toBeLessThanOrEqual(baseline);
  });

  it("does not leak memory or tables over repeated runs", async () => {
    const cross = new CrossDatabase({ duckdb: duckConn });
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
    const cross = new CrossDatabase({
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
      const cross = new CrossDatabase({
        duckdb: duckConn,
        storage: { file: file() },
      });

      let database: string | undefined;
      const result = await cross.query({
        sources: createSources(),
        query: async ({ dsDuck, ref, tables }) => {
          database = tables.names.databaseName;
          // the tables are really in the file
          const inFile = await getMaterializedTables(duckConn);
          expect(inFile.map((row) => row.database_name)).toStrictEqual([
            database,
            database,
          ]);
          return await dsDuck.query(sql<{ n: number }>`
            SELECT CAST(count(*) AS INTEGER) AS n
            FROM ${ref.names} a JOIN ${ref.decimals} b ON a.id = b.id`);
        },
      });

      expect(result.error).toBeUndefined();
      expect(result.data).toStrictEqual([{ n: testDataCount }]);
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

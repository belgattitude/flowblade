/* oxlint-disable typescript/no-deprecated -- tests withMaterializedKyselyQuery, replaced by CrossQuery */
import type { DuckDBConnection } from "@duckdb/node-api";
import { QMeta } from "@flowblade/core";
import { createQResultSuccess } from "@flowblade/core/datasource";
import { sql } from "@flowblade/sql-tag";
import { describe, expect } from "vitest";
import * as z from "zod";

import { createDummyKyselyDb } from "#tests/utils/create-dummy-kysely-db.ts";
import { createDuckTest } from "#tests/utils/duck-test.ts";

import { NativeChunkAppenderStrategy } from "../../loader/strategies/native-chunk-appender/native-chunk-appender-strategy.ts";
import { PreparedInsertStrategy } from "../../loader/strategies/prepared-insert/prepared-insert-strategy.ts";
import type { AnySelectQueryBuilder } from "./kysely-query-with-zod-schema.ts";
import { KyselyQueryWithZodSchema } from "./kysely-query-with-zod-schema.ts";
import { withMaterializedKyselyQuery } from "./with-materialized-kysely-query.ts";

const it = createDuckTest();

describe("withMaterializedKyselyQuery", () => {
  type DB = {
    user: {
      id: number;
      name: string;
    };
  };
  const db = createDummyKyselyDb<DB>("postgresql");

  it("should materialize the query as table", async ({ conn: duckConn }) => {
    const query = db.selectFrom("user").select(["id", "name"]);

    const schema = z.strictObject({
      id: z.int32(),
      name: z.string(),
    });

    const table = new KyselyQueryWithZodSchema({
      query,
      schema,
    });

    const result = await withMaterializedKyselyQuery({
      duckConn,
      table,
      query: async ({ dsDuck, table }) =>
        await dsDuck.query(
          sql<{
            id: number;
            name: string;
          }>`SELECT * FROM ${sql.raw(table.getFullName())}`
        ),
    });

    expect(result.isError()).toBe(false);

    const { data, meta, error } = result;

    expect(error).toBeUndefined();

    const spans = meta.getSpans();

    expect(spans).toHaveLength(2);

    const [materializationSpan, ...otherSpans] =
      meta.getSpansByType("materialization");

    expect(otherSpans).toHaveLength(0);
    expect(materializationSpan).toMatchObject({
      type: "materialization",
      ddl: expect.stringMatching(/^CREATE TABLE/),
      tableName: expect.stringMatching(/^_materialized/),
      affectedRows: expect.any(Number),
      timeMs: expect.any(Number),
    });

    // spans must survive a map (QMeta.withSpan) and JSON serialization
    const mapped = result.map((row) => row);

    expect(mapped.meta.getSpans().map((span) => span.type)).toStrictEqual([
      "materialization",
      "sql",
      "map",
    ]);
    expect(() => JSON.stringify(mapped.meta)).not.toThrow();
    expect(spans.map((span) => span.type)).toStrictEqual([
      "materialization",
      "sql",
    ]);
    expect(meta.getLatestSpan()?.type).toBe("sql");

    expect(data).toStrictEqual([]);
  });

  it("should materialize with the native chunk appender", async ({
    conn: duckConn,
  }) => {
    const table = new KyselyQueryWithZodSchema({
      query: db.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    });

    const result = await withMaterializedKyselyQuery({
      duckConn,
      table,
      strategy: new NativeChunkAppenderStrategy(),
      query: async ({ dsDuck, table }) =>
        await dsDuck.query(
          sql<{ id: number }>`SELECT id FROM ${sql.raw(table.getFullName())}`
        ),
    });

    expect(result.error).toBeUndefined();
    expect(result.meta.getSpansByType("materialization")).toHaveLength(1);
  });

  it("reports rows actually materialized when conflicts are ignored", async ({
    conn: duckConn,
  }) => {
    const query = {
      async *stream() {
        yield { id: 1 };
        yield { id: 1 };
        yield { id: 2 };
      },
    } as unknown as AnySelectQueryBuilder;
    const table = new KyselyQueryWithZodSchema({
      query,
      schema: z.strictObject({ id: z.int32().meta({ primaryKey: true }) }),
    });

    const result = await withMaterializedKyselyQuery({
      duckConn,
      table,
      strategy: new PreparedInsertStrategy({ onConflict: "ignore" }),
      query: async ({ dsDuck, table }) =>
        await dsDuck.query(
          sql<{
            id: number;
          }>`SELECT id FROM ${sql.raw(table.getFullName())} ORDER BY id`
        ),
    });

    expect(result.error).toBeUndefined();
    expect(result.data).toStrictEqual([{ id: 1 }, { id: 2 }]);
    expect(result.meta.getSpansByType("materialization")[0]?.affectedRows).toBe(
      2
    );
  });

  describe("materialized table cleanup", () => {
    const createTable = () =>
      new KyselyQueryWithZodSchema({
        query: db.selectFrom("user").select(["id", "name"]),
        schema: z.strictObject({ id: z.int32(), name: z.string() }),
      });

    const tableExists = async (duckConn: DuckDBConnection, name: string) => {
      const reader = await duckConn.runAndReadAll(
        `SELECT count(*) AS count FROM duckdb_tables() WHERE table_name = '${name}'`
      );
      return Number(reader.getRowObjectsJS()[0]?.count) > 0;
    };

    it("should drop the table once the query is done", async ({
      conn: duckConn,
    }) => {
      let tableName = "";
      let existedDuringQuery = false;
      const result = await withMaterializedKyselyQuery({
        duckConn,
        table: createTable(),
        query: async ({ dsDuck, table }) => {
          tableName = table.getFullName();
          existedDuringQuery = await tableExists(duckConn, tableName);
          return await dsDuck.query(
            sql<{ id: number }>`SELECT id FROM ${sql.raw(tableName)}`
          );
        },
      });

      expect(result.isError()).toBe(false);
      expect(existedDuringQuery).toBe(true);
      await expect(tableExists(duckConn, tableName)).resolves.toBe(false);
    });

    it("should drop the table when the row stream throws midway", async ({
      conn: duckConn,
    }) => {
      const failingTable = createTable();
      failingTable.getQuery = (() => {
        return {
          stream: async function* streamRows() {
            yield { id: 1, name: "a" };
            throw new Error("stream boom");
          },
        };
      }) as unknown as typeof failingTable.getQuery;

      let queryCalled = false;
      const result = await withMaterializedKyselyQuery({
        duckConn,
        table: failingTable,
        query: async () => {
          queryCalled = true;
          return createQResultSuccess([], new QMeta({}));
        },
      });

      expect(queryCalled).toBe(false);
      expect(result.isError()).toBe(true);
      expect(result.error?.message).toMatch(
        /Can't materialize table _materialized.*stream boom/
      );
      // The original error is kept (loader error, caused by the stream one)
      expect(result.error?.cause).toMatchObject({
        cause: expect.objectContaining({ message: "stream boom" }),
      });

      const leftovers = await duckConn.runAndReadAll(
        `SELECT count(*) AS count FROM duckdb_tables() WHERE table_name LIKE '_materialized%'`
      );

      expect(Number(leftovers.getRowObjectsJS()[0]?.count)).toBe(0);
    });

    it("should drop the table when the query fails", async ({
      conn: duckConn,
    }) => {
      let tableName = "";
      const result = await withMaterializedKyselyQuery({
        duckConn,
        table: createTable(),
        query: async ({ dsDuck, table }) => {
          tableName = table.getFullName();
          return await dsDuck.query(sql`SELECT * FROM does_not_exist`);
        },
      });

      expect(result.isError()).toBe(true);
      await expect(tableExists(duckConn, tableName)).resolves.toBe(false);
    });

    it("should drop the table when the query throws", async ({
      conn: duckConn,
    }) => {
      let tableName = "";

      await expect(
        withMaterializedKyselyQuery({
          duckConn,
          table: createTable(),
          query: ({ table }) => {
            tableName = table.getFullName();
            throw new Error("boom");
          },
        })
      ).rejects.toThrow("boom");
      expect(tableName).not.toBe("");
      await expect(tableExists(duckConn, tableName)).resolves.toBe(false);
    });
  });

  describe("signal", () => {
    it("should not run the query when the signal is already aborted", async ({
      conn: duckConn,
    }) => {
      let queryCalled = false;
      const result = await withMaterializedKyselyQuery({
        duckConn,
        table: new KyselyQueryWithZodSchema({
          query: db.selectFrom("user").select(["id", "name"]),
          schema: z.strictObject({ id: z.int32(), name: z.string() }),
        }),
        signal: AbortSignal.abort(),
        query: async () => {
          queryCalled = true;
          return createQResultSuccess([], new QMeta({}));
        },
      });

      expect(queryCalled).toBe(false);
      expect(result.isError()).toBe(true);
      expect(result.error?.cause).toMatchObject({ name: "AbortError" });

      const leftovers = await duckConn.runAndReadAll(
        `SELECT count(*) AS count FROM duckdb_tables() WHERE table_name LIKE '_materialized%'`
      );

      expect(Number(leftovers.getRowObjectsJS()[0]?.count)).toBe(0);
    });

    it("should give the signal to the kysely stream and to the query", async ({
      conn: duckConn,
    }) => {
      const table = new KyselyQueryWithZodSchema({
        query: db.selectFrom("user").select(["id", "name"]),
        schema: z.strictObject({ id: z.int32(), name: z.string() }),
      });
      let streamOptions: unknown;
      table.getQuery = (() => {
        return {
          stream: async function* streamRows(options: unknown) {
            streamOptions = options;
            yield { id: 1, name: "a" };
          },
        };
      }) as unknown as typeof table.getQuery;

      const { signal } = new AbortController();
      let querySignal: AbortSignal | undefined;
      const result = await withMaterializedKyselyQuery({
        duckConn,
        table,
        signal,
        query: async ({ signal: received }) => {
          querySignal = received;
          return createQResultSuccess([], new QMeta({}));
        },
      });

      expect(result.isError()).toBe(false);
      expect(streamOptions).toStrictEqual({ chunkSize: 2048, signal });
      expect(querySignal).toBe(signal);
    });
  });

  describe("database and schema options", () => {
    const createTable = () =>
      new KyselyQueryWithZodSchema({
        query: db.selectFrom("user").select(["id", "name"]),
        schema: z.strictObject({ id: z.int32(), name: z.string() }),
      });

    const countTables = async (duckConn: DuckDBConnection, where: string) => {
      const reader = await duckConn.runAndReadAll(
        `SELECT count(*) AS count FROM duckdb_tables() WHERE ${where}`
      );
      return Number(reader.getRowObjectsJS()[0]?.count);
    };

    it.beforeAll(async ({ conn: duckConn }) => {
      await duckConn.run(`ATTACH ':memory:' AS scratch`);
      await duckConn.run(`CREATE SCHEMA scratch.staging`);
    });

    it("should create the table in the given database and schema", async ({
      conn: duckConn,
    }) => {
      let fullName = "";
      let tablesDuringQuery = 0;
      const result = await withMaterializedKyselyQuery({
        duckConn,
        table: createTable(),
        database: "scratch",
        schema: "staging",
        query: async ({ dsDuck, table }) => {
          fullName = table.getFullName();
          tablesDuringQuery = await countTables(
            duckConn,
            `database_name = 'scratch' AND schema_name = 'staging' AND table_name = '${table.tableName}'`
          );
          return await dsDuck.query(
            sql<{ id: number }>`SELECT id FROM ${sql.raw(fullName)}`
          );
        },
      });

      expect(result.isError()).toBe(false);
      expect(fullName).toMatch(/^scratch\.staging\._materialized_/);
      expect(tablesDuringQuery).toBe(1);
      expect(result.meta.getSpansByType("materialization")[0]?.tableName).toBe(
        fullName
      );
      await expect(
        countTables(
          duckConn,
          `database_name = 'scratch' AND schema_name = 'staging'`
        )
      ).resolves.toBe(0);
    });

    it.for([
      ["database", { database: "scratch; DROP TABLE x" }],
      ["schema", { schema: "staging--" }],
    ] as const)(
      "should reject an invalid %s name",
      async ([kind, options], { conn: duckConn }) => {
        let queryCalled = false;
        const result = await withMaterializedKyselyQuery({
          duckConn,
          table: createTable(),
          ...options,
          query: async () => {
            queryCalled = true;
            return createQResultSuccess([], new QMeta({}));
          },
        });

        expect(queryCalled).toBe(false);
        expect(result.error?.message).toMatch(
          new RegExp(`^Invalid ${kind} name`)
        );
      }
    );
  });
});

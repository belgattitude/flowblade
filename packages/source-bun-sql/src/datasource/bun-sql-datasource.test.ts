import { QErrors } from "@flowblade/core";
import type { Logger } from "@logtape/logtape";
import { SQL } from "bun";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sql, type SqlTag } from "../index.ts";
import { BunSqlDatasource } from "./bun-sql-datasource.ts";

type Product = { id: number; name: string };

type LogMethod = (message: string, props?: Record<string, unknown>) => void;

const createLogger = () => {
  const logger = {
    debug: vi.fn<LogMethod>(),
    info: vi.fn<LogMethod>(),
    warn: vi.fn<LogMethod>(),
    error: vi.fn<LogMethod>(),
  };
  return { logger: logger as unknown as Logger, spies: logger };
};

const selectAll = sql<Product>`SELECT id, name FROM product ORDER BY id`;

describe("BunSqlDatasource on SQLite in memory", () => {
  let connection: SQL;
  let ds: BunSqlDatasource;

  beforeEach(async () => {
    connection = new SQL("sqlite://:memory:");
    ds = new BunSqlDatasource({ connection });
    await connection.unsafe(
      "CREATE TABLE product (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE)"
    );
    await connection.unsafe("INSERT INTO product VALUES (1, 'a'), (2, 'b')");
  });

  afterEach(async () => {
    await connection.close();
  });

  describe("constructor", () => {
    it("should tell what it supports", () => {
      expect(ds.features).toStrictEqual({
        transactions: true,
        savepoints: true,
        isolationLevels: [],
        accessMode: false,
        queryRetry: true,
        queryCancellation: false,
        streaming: false,
        streamCancellation: false,
        columnModel: false,
      });
      expect(ds.getConnection()).toBe(connection);
    });

    it("should tell what it supports on Postgres", () => {
      const postgres = new BunSqlDatasource({
        // it doesn't connect
        connection: new SQL("postgres://localhost/test"),
      });

      expect(postgres.features).toStrictEqual({
        transactions: true,
        savepoints: true,
        isolationLevels: [
          "read uncommitted",
          "read committed",
          "repeatable read",
          "serializable",
        ],
        accessMode: true,
        queryRetry: true,
        queryCancellation: true,
        streaming: false,
        streamCancellation: false,
        columnModel: true,
      });
    });

    it("should refuse an unsupported database", () => {
      expect(
        () =>
          new BunSqlDatasource({
            connection: new SQL("mysql://localhost/test"),
          })
      ).toThrow("The database 'mysql' isn't supported");
    });

    it("should refuse invalid default options", () => {
      expect(
        () =>
          new BunSqlDatasource({
            connection,
            defaultOptions: { query: { timeout: -1 } },
          })
      ).toThrow(RangeError);
    });
  });

  describe("query", () => {
    it("should return the rows, as a plain array", async () => {
      const { data, error, meta } = await ds.query(selectAll, {
        name: "getProducts",
      });

      expect(error).toBeUndefined();
      expect(data).toStrictEqual([
        { id: 1, name: "a" },
        { id: 2, name: "b" },
      ]);
      expect(meta.name).toBe("getProducts");
      expect(meta.columnModel).toBeUndefined();
      expect(meta.getSpansByType("sql")).toMatchObject([
        { params: [], affectedRows: 0 },
      ]);
    });

    it("should send the values as parameters", async () => {
      const name = "x'); DROP TABLE product; --";
      const insert = await ds.query(
        sql`INSERT INTO product (id, name) VALUES (${3}, ${name})`
      );
      const { data } = await ds.queryOneOrThrow(
        sql<Product>`SELECT ${sql.identifier("id")}, name FROM product WHERE id = ${3}`
      );

      expect(insert.data).toStrictEqual([]);
      expect(insert.meta.getSpansByType("sql")).toMatchObject([
        {
          sql: "INSERT INTO product (id, name) VALUES (?, ?)",
          params: [3, name],
          affectedRows: 1,
        },
      ]);
      expect(data).toStrictEqual({ id: 3, name });
    });

    it("should return the error of the database", async () => {
      const insert = sql`INSERT INTO product VALUES (${1}, ${"c"})`;
      const { data, error, meta } = await ds.query(insert);

      expect(data).toBeUndefined();
      expect(error).toMatchObject({
        code: "QUERY_FAILED",
        message: "UNIQUE constraint failed: product.id",
      });
      expect(error?.cause).toBeInstanceOf(SQL.SQLiteError);
      expect(meta.getSpansByType("sql")).toHaveLength(1);
      await expect(ds.queryOrThrow(insert)).rejects.toThrow(
        QErrors.QueryFailed
      );
    });

    it("should return an error for a query of the sql tag of Bun", async () => {
      const query = connection`SELECT 1`;
      const { error } = await ds.query(query as unknown as SqlTag<unknown[]>);

      expect(error).toMatchObject({
        code: "QUERY_FAILED",
        cause: expect.any(TypeError) as unknown,
      });
      expect(error?.message).toContain("not the one of Bun");
    });

    it("should return an error for an invalid option", async () => {
      const invalid = await ds.query(selectAll, { timeout: -1 });
      const invalidRetry = await ds.query(selectAll, {
        timeout: -1,
        retry: true,
      });

      for (const { error } of [invalid, invalidRetry]) {
        expect(error?.code).toBe("QUERY_FAILED");
        expect(error?.cause).toBeInstanceOf(RangeError);
      }
    });

    it("should not run with an aborted signal", async () => {
      const reason = new Error("stop");
      const { error } = await ds.query(sql`DELETE FROM product`, {
        signal: AbortSignal.abort(reason),
      });

      expect(error).toMatchObject({ code: "ABORTED", cause: reason });
      await expect(ds.queryOrThrow(selectAll)).resolves.toMatchObject({
        data: { length: 2 },
      });
    });

    it("should run a query with several statements", async () => {
      const { error } = await ds.query(
        sql`CREATE TABLE x (id INT); CREATE TABLE y (id INT);`
      );

      expect(error).toBeUndefined();
      await expect(ds.query(sql`SELECT * FROM y`)).resolves.toMatchObject({
        data: [],
      });
    });
  });

  describe("queryOne", () => {
    const selectOne = (id: number) =>
      sql<Product>`SELECT id, name FROM product WHERE id = ${id}`;

    it("should return a row, null, or an error", async () => {
      const one = await ds.queryOne(selectOne(1));
      const none = await ds.queryOne(selectOne(9));
      const many = await ds.queryOne(selectAll);

      expect(one.data).toStrictEqual({ id: 1, name: "a" });
      expect(none.data).toBeNull();
      expect(many.error?.code).toBe("TOO_MANY_RESULTS");
    });

    it("should throw with queryOneOrThrow", async () => {
      await expect(ds.queryOneOrThrow(selectOne(9))).rejects.toThrow(
        QErrors.NoResult
      );
      await expect(ds.queryOneOrThrow(selectAll)).rejects.toThrow(
        QErrors.TooManyResults
      );
      await expect(
        ds.queryOneOrThrow(selectOne(9), { defaultValue: null })
      ).resolves.toMatchObject({ data: null });
    });
  });

  describe("stream", () => {
    it("should throw, it isn't implemented", () => {
      expect(() => ds.stream(selectAll)).toThrow(
        "stream() is not implemented: Bun.sql can't read the rows one at a time yet, use query()"
      );
    });
  });

  describe("retry", () => {
    const isTransactionConflict = (error: unknown) =>
      error instanceof SQL.SQLiteError &&
      error.code === "SQLITE_CONSTRAINT_PRIMARYKEY";
    const insert = sql`INSERT INTO product VALUES (${1}, ${"c"})`;

    it("should run a conflicting query again", async () => {
      const { logger, spies } = createLogger();
      const retried = new BunSqlDatasource({
        connection,
        logger,
        isTransactionConflict,
        defaultOptions: { query: { retry: { baseDelayMs: 0 } } },
      });
      const { error, meta } = await retried.query(insert, {
        retry: { maxAttempts: 3 },
      });

      expect(error?.code).toBe("QUERY_CONFLICT");
      expect(meta.getSpansByType("sql")).toMatchObject([{ retries: 2 }]);
      // only once: the attempts that are retried aren't errors
      expect(spies.error).toHaveBeenCalledOnce();
    });

    it("should not see the error of a predicate as a conflict", async () => {
      const { logger, spies } = createLogger();
      const { error } = await new BunSqlDatasource({
        connection,
        logger,
        isTransactionConflict: () => {
          throw new Error("oops");
        },
      }).query(insert);

      expect(error?.code).toBe("QUERY_FAILED");
      expect(spies.warn).toHaveBeenCalledWith(
        expect.stringContaining("isTransactionConflict failed"),
        { errorMessage: "oops" }
      );
    });
  });

  describe("logs", () => {
    const insert = sql`INSERT INTO product VALUES (${1}, ${"secret"})`;

    it("should log the queries", async () => {
      const { logger, spies } = createLogger();
      const logged = new BunSqlDatasource({ connection, logger });
      await logged.query(selectAll, { name: "getProducts" });
      await logged.query(insert);

      expect(spies.info).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ queryName: "getProducts", source: "bun-sql" })
      );
      expect(spies.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          params: [1, "secret"],
          errorMessage: "UNIQUE constraint failed: product.id",
        })
      );
    });

    it("should not log the values with logParams: false", async () => {
      const { logger, spies } = createLogger();
      const { error } = await new BunSqlDatasource({
        connection,
        logger,
        logParams: false,
      }).query(insert);

      expect(error?.message).toBe(
        "Query failed (code SQLITE_CONSTRAINT_PRIMARYKEY)"
      );
      expect(JSON.stringify(spies.error.mock.calls)).not.toContain("secret");
    });
  });
});

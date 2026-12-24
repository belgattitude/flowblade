import { QErrors } from "@flowblade/core";
import { sql } from "@flowblade/sql-tag";
import { describe, expect, it, vi } from "vitest";

import {
  createFakeOperation,
  createFakeSession,
} from "../../tests/utils/fake-session.ts";
import { DatabricksDatasource } from "./databricks-datasource.ts";

const createDs = (
  ...args: Parameters<typeof createFakeSession>
): ReturnType<typeof createFakeSession> & { ds: DatabricksDatasource } => {
  const fake = createFakeSession(...args);
  return {
    ...fake,
    ds: new DatabricksDatasource({ connection: fake.session }),
  };
};

const rows = [
  { id: 1, name: "a" },
  { id: 2, name: "b" },
];

describe("DatabricksDatasource", () => {
  it("should declare its features", () => {
    const { ds } = createDs();

    expect(ds.features).toStrictEqual({
      transactions: false,
      savepoints: false,
      isolationLevels: [],
      accessMode: false,
      queryRetry: false,
      queryCancellation: true,
      streaming: true,
      streamCancellation: true,
      columnModel: false,
    });
    expect("transaction" in ds).toBe(false);
  });

  describe("getConnection", () => {
    it("should return the session", () => {
      const { ds, session } = createDs();

      expect(ds.getConnection()).toBe(session);
    });
  });

  describe("query", () => {
    it("should return the rows and the meta", async () => {
      const { ds, executeStatement, operation } = createDs(
        createFakeOperation({ rows })
      );
      const { data, error, meta } = await ds.query(
        sql<{ id: number; name: string }>`SELECT id, name FROM product`,
        { name: "getProducts" }
      );

      expect(error).toBeUndefined();
      expect(data).toStrictEqual(rows);
      expect(meta.name).toBe("getProducts");

      const [span] = meta.getSpansByType("sql");

      expect(span).toMatchObject({
        sql: "SELECT id, name FROM product",
        params: [],
        affectedRows: 2,
      });
      expect(executeStatement).toHaveBeenCalledOnce();
      // the statement is released
      expect(operation.close).toHaveBeenCalledOnce();
    });

    it("should send the values as positional parameters", async () => {
      const { ds, executeStatement } = createDs();
      const brand = "acme";
      await ds.query(
        sql`SELECT id FROM product WHERE brand = ${brand} AND price > ${10}`
      );

      expect(executeStatement).toHaveBeenCalledWith(
        "SELECT id FROM product WHERE brand = ? AND price > ?",
        { ordinalParameters: ["acme", 10] }
      );
    });

    it("should not interpolate the values in the sql", async () => {
      const { ds, executeStatement } = createDs();
      await ds.query(sql`SELECT ${"x'; DROP TABLE t; --"} AS c`);
      const [statement] = executeStatement.mock.calls[0] ?? [];

      expect(statement).toBe("SELECT ? AS c");
    });

    it("should quote the identifiers for databricks", async () => {
      const { ds, executeStatement } = createDs();
      await ds.query(
        sql`SELECT * FROM ${sql.identifier("main", "product")} WHERE id = ${1}`
      );

      expect(executeStatement).toHaveBeenCalledWith(
        "SELECT * FROM `main`.`product` WHERE id = ?",
        { ordinalParameters: [1] }
      );
    });

    it("should accept a sql and values object", async () => {
      const { ds, executeStatement } = createDs();
      await ds.query({ sql: "SELECT ? AS c", values: [1] });

      expect(executeStatement).toHaveBeenCalledWith("SELECT ? AS c", {
        ordinalParameters: [1],
      });
    });

    it("should pass the statement options, the query ones win", async () => {
      const fake = createFakeSession();
      const ds = new DatabricksDatasource({
        connection: fake.session,
        defaultOptions: {
          query: { queryTimeout: 30, queryTags: { app: "default" } },
        },
      });
      await ds.query(sql`SELECT 1`);

      expect(fake.executeStatement).toHaveBeenLastCalledWith("SELECT 1", {
        ordinalParameters: [],
        queryTimeout: 30,
        queryTags: { app: "default" },
      });

      await ds.query(sql`SELECT 1`, { queryTimeout: 5 });

      expect(fake.executeStatement).toHaveBeenLastCalledWith("SELECT 1", {
        ordinalParameters: [],
        queryTimeout: 5,
        queryTags: { app: "default" },
      });
    });

    it("should return a QUERY_FAILED error with the driver error as cause", async () => {
      const cause = new Error("[TABLE_OR_VIEW_NOT_FOUND] nope");
      const { ds } = createDs(createFakeOperation({ fetchError: cause }));
      const { data, error, meta } = await ds.query(sql`SELECT * FROM nope`);

      expect(data).toBeUndefined();
      expect(error?.code).toBe("QUERY_FAILED");
      expect(error?.message).toContain("TABLE_OR_VIEW_NOT_FOUND");
      expect(error?.cause).toBe(cause);
      expect(meta.getSpansByType("sql")).toHaveLength(1);
    });

    it("should keep the message of a driver StatusError, which isn't an Error", async () => {
      const cause = { name: "Status Error", message: "[PARSE_SYNTAX_ERROR] x" };
      const { ds } = createDs(undefined, cause);
      const { error } = await ds.query(sql`SELEC 1`);

      expect(error?.message).toContain("[PARSE_SYNTAX_ERROR] x");
      expect(error?.cause).toBe(cause);
    });

    it("should return a QUERY_FAILED error when the statement can't be submitted", async () => {
      const cause = new Error("connection closed");
      const { ds } = createDs(undefined, cause);
      const { error } = await ds.query(sql`SELECT 1`);

      expect(error?.code).toBe("QUERY_FAILED");
      expect(error?.cause).toBe(cause);
    });

    it("should still return the result when the statement can't be closed", async () => {
      const { ds } = createDs(
        createFakeOperation({ rows, closeError: new Error("close failed") })
      );
      const { data, error } = await ds.query(sql`SELECT 1`);

      expect(error).toBeUndefined();
      expect(data).toStrictEqual(rows);
    });

    describe("abort", () => {
      it("should return ABORTED when aborted while the statement is closed", async () => {
        const controller = new AbortController();
        const operation = createFakeOperation({ rows });
        operation.close.mockImplementationOnce(async () => {
          controller.abort(new Error("late"));
          return {};
        });
        const { ds } = createDs(operation);
        const { data, error } = await ds.query(sql`SELECT 1`, {
          signal: controller.signal,
        });

        expect(data).toBeUndefined();
        expect(error?.code).toBe("ABORTED");
      });

      it("should not wait for the submission after a timeout, and cancel the statement", async () => {
        const { ds, executeStatement, operation } = createDs();
        const submitted = Promise.withResolvers<typeof operation>();
        executeStatement.mockReturnValue(submitted.promise);

        const { error } = await ds.query(sql`SELECT 1`, { timeout: 10 });
        const read = async () =>
          await Array.fromAsync(ds.stream(sql`SELECT 1`, { timeout: 10 }));

        expect(error?.code).toBe("ABORTED");
        await expect(read()).rejects.toMatchObject({ code: "ABORTED" });
        expect(operation.cancel).not.toHaveBeenCalled();

        submitted.resolve(operation);

        await expect.poll(() => operation.close.mock.calls.length).toBe(2);
        expect(operation.cancel).toHaveBeenCalledTimes(2);
      });

      it("should not wait for the cleanup after a timeout", async () => {
        const fetchError = new Error("fetch failed");
        const createStuck = () => {
          const { ds, operation } = createDs(createFakeOperation({ rows }));
          // the driver never answers
          operation.close.mockReturnValue(
            Promise.withResolvers<never>().promise
          );
          return { ds, operation };
        };
        const failed = createStuck();
        failed.operation.fetchAll.mockRejectedValue(fetchError);
        const stopped = createStuck();
        const read: unknown[] = [];

        const { error } = await failed.ds.query(sql`SELECT 1`, { timeout: 20 });
        for await (const row of stopped.ds.stream(sql`SELECT 1`, {
          timeout: 20,
        })) {
          read.push(row);
          break;
        }

        // failed before the timeout: it's still the reason
        expect(error).toMatchObject({
          code: "QUERY_FAILED",
          cause: fetchError,
        });
        expect(read).toHaveLength(1);
        expect(failed.operation.close).toHaveBeenCalledOnce();
        expect(stopped.operation.close).toHaveBeenCalledOnce();
      });

      it("should return ABORTED without running when already aborted", async () => {
        const { ds, executeStatement } = createDs();
        const reason = new Error("stop");
        const { error } = await ds.query(sql`SELECT 1`, {
          signal: AbortSignal.abort(reason),
        });

        expect(error?.code).toBe("ABORTED");
        expect(error?.cause).toBe(reason);
        expect(executeStatement).not.toHaveBeenCalled();
      });

      it("should cancel the statement and return ABORTED when aborted while running", async () => {
        let open!: () => void;
        const fetchGate = new Promise<void>((resolve) => {
          open = resolve;
        });
        const operation = createFakeOperation({ rows, fetchGate });
        const { ds } = createDs(operation);
        const controller = new AbortController();
        const reason = new Error("too slow");

        const pending = ds.query(sql`SELECT 1`, { signal: controller.signal });
        // wait for the statement to be submitted
        await vi.waitFor(() => {
          expect(operation.fetchAll).toHaveBeenCalled();
        });
        controller.abort(reason);
        open();
        const { data, error } = await pending;

        expect(operation.cancel).toHaveBeenCalledOnce();
        expect(data).toBeUndefined();
        expect(error?.code).toBe("ABORTED");
        expect(error?.cause).toBe(reason);
        expect(operation.close).toHaveBeenCalledOnce();
      });

      it.each([
        ["of the query", { timeout: 20 }, undefined],
        ["by default", undefined, { query: { timeout: 20 } }],
      ])(
        "should cancel the statement after the timeout %s",
        async (_name, options, defaultOptions) => {
          // the driver never answers
          const fetchGate = Promise.withResolvers<undefined>().promise;
          const operation = createFakeOperation({ rows, fetchGate });
          const ds = new DatabricksDatasource({
            connection: createFakeSession(operation).session,
            ...(defaultOptions === undefined ? {} : { defaultOptions }),
          });

          const { error } = await ds.query(sql`SELECT 1`, options);

          expect(error?.code).toBe("ABORTED");
          expect(error?.cause).toMatchObject({ name: "TimeoutError" });
          expect(operation.cancel).toHaveBeenCalledOnce();
          expect(operation.close).toHaveBeenCalledOnce();
        }
      );

      it("should report ABORTED, not the driver error, when the cancellation fails the fetch", async () => {
        let open!: () => void;
        const fetchGate = new Promise<void>((resolve) => {
          open = resolve;
        });
        const operation = createFakeOperation({
          fetchGate,
          fetchError: new Error("Operation was cancelled"),
        });
        const { ds } = createDs(operation);
        const controller = new AbortController();

        const pending = ds.query(sql`SELECT 1`, { signal: controller.signal });
        await vi.waitFor(() => {
          expect(operation.fetchAll).toHaveBeenCalled();
        });
        controller.abort(new Error("stop"));
        open();
        const { error } = await pending;

        expect(error?.code).toBe("ABORTED");
      });
    });
  });

  describe("stream timeout", () => {
    const timeoutError = {
      code: "ABORTED",
      cause: expect.objectContaining({ name: "TimeoutError" }),
    };

    it.each([
      ["of the stream", { timeout: 20 }, undefined],
      ["by default", undefined, { stream: { timeout: 20 } }],
    ])(
      "should stop waiting for a stalled fetch after the timeout %s",
      async (_name, options, defaultOptions) => {
        const operation = createFakeOperation({
          rows,
          fetchGate: Promise.withResolvers<undefined>().promise,
        });
        const ds = new DatabricksDatasource({
          connection: createFakeSession(operation).session,
          ...(defaultOptions === undefined ? {} : { defaultOptions }),
        });

        await expect(
          Array.fromAsync(ds.stream(sql`SELECT 1`, options))
        ).rejects.toMatchObject(timeoutError);
        expect(operation.cancel).toHaveBeenCalledOnce();
        expect(operation.close).toHaveBeenCalledOnce();
      }
    );

    it("should not use the default timeout of the queries", async () => {
      const gate = Promise.withResolvers<undefined>();
      const ds = new DatabricksDatasource({
        connection: createFakeSession(
          createFakeOperation({ rows, fetchGate: gate.promise })
        ).session,
        defaultOptions: { query: { timeout: 1 } },
      });
      setTimeout(() => {
        gate.resolve(undefined);
      }, 30);

      await expect(
        Array.fromAsync(ds.stream(sql`SELECT 1`))
      ).resolves.toStrictEqual(rows);
    });
  });

  describe("queryOrThrow", () => {
    it("should return the rows and the meta", async () => {
      const { ds } = createDs(createFakeOperation({ rows }));
      const { data, meta } = await ds.queryOrThrow(sql`SELECT 1`);

      expect(data).toStrictEqual(rows);
      expect(meta.getSpansByType("sql")).toHaveLength(1);
    });

    it("should throw a QueryFailed error", async () => {
      const cause = new Error("boom");
      const { ds } = createDs(createFakeOperation({ fetchError: cause }));
      const error = await ds
        .queryOrThrow(sql`SELECT 1`)
        .catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.QueryFailed);
      expect((error as Error).message).toBe("Query failed: boom");
      expect((error as Error).cause).toBe(cause);
    });

    it("should throw an Aborted error", async () => {
      const { ds } = createDs();
      const reason = new Error("stop");
      const error = await ds
        .queryOrThrow(sql`SELECT 1`, { signal: AbortSignal.abort(reason) })
        .catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.Aborted);
      expect((error as Error).cause).toBe(reason);
    });

    it("should throw the error of the onError factory, per query or by default", async () => {
      class MyError extends Error {}
      const fake = createFakeSession(
        createFakeOperation({ fetchError: new Error("boom") })
      );
      const ds = new DatabricksDatasource({
        connection: fake.session,
        defaultOptions: {
          queryOrThrow: { onError: () => new MyError("default") },
        },
      });

      await expect(ds.queryOrThrow(sql`SELECT 1`)).rejects.toThrow(
        new MyError("default")
      );
      await expect(
        ds.queryOrThrow(sql`SELECT 1`, {
          onError: () => new MyError("per query"),
        })
      ).rejects.toThrow("per query");
    });
  });

  describe("queryOne", () => {
    it("should return the row", async () => {
      const { ds } = createDs(createFakeOperation({ rows: [rows[0]!] }));
      const { data, error } = await ds.queryOne(sql`SELECT 1`);

      expect(error).toBeUndefined();
      expect(data).toStrictEqual(rows[0]);
    });

    it("should return null without a row", async () => {
      const { ds } = createDs();
      const { data, error } = await ds.queryOne(sql`SELECT 1`);

      expect(error).toBeUndefined();
      expect(data).toBeNull();
    });

    it("should return TOO_MANY_RESULTS with several rows", async () => {
      const { ds } = createDs(createFakeOperation({ rows }));
      const { error } = await ds.queryOne(sql`SELECT 1`);

      expect(error?.code).toBe("TOO_MANY_RESULTS");
    });

    it("should return the query error", async () => {
      const { ds } = createDs(
        createFakeOperation({ fetchError: new Error("boom") })
      );
      const { error } = await ds.queryOne(sql`SELECT 1`);

      expect(error?.code).toBe("QUERY_FAILED");
    });
  });

  describe("queryOneOrThrow", () => {
    it("should return the row", async () => {
      const { ds } = createDs(createFakeOperation({ rows: [rows[0]!] }));
      const { data } = await ds.queryOneOrThrow(sql`SELECT 1`);

      expect(data).toStrictEqual(rows[0]);
    });

    it("should throw NoResult without a row, unless a default value is given", async () => {
      const { ds } = createDs();

      await expect(ds.queryOneOrThrow(sql`SELECT 1`)).rejects.toBeInstanceOf(
        QErrors.NoResult
      );

      const { data } = await ds.queryOneOrThrow(sql`SELECT 1`, {
        defaultValue: { id: 0 },
      });

      expect(data).toStrictEqual({ id: 0 });
    });

    it("should throw TooManyResults with several rows", async () => {
      const { ds } = createDs(createFakeOperation({ rows }));

      await expect(ds.queryOneOrThrow(sql`SELECT 1`)).rejects.toBeInstanceOf(
        QErrors.TooManyResults
      );
    });

    it("should use the onNoResult factory of the default options", async () => {
      class NotFound extends Error {}
      const fake = createFakeSession();
      const ds = new DatabricksDatasource({
        connection: fake.session,
        defaultOptions: {
          queryOneOrThrow: { onNoResult: () => new NotFound("not found") },
        },
      });

      await expect(ds.queryOneOrThrow(sql`SELECT 1`)).rejects.toBeInstanceOf(
        NotFound
      );
    });
  });

  describe("stream", () => {
    it("should yield the rows and release the statement", async () => {
      const { ds, operation, executeStatement } = createDs(
        createFakeOperation({ rows })
      );
      const streamed: unknown[] = [];
      for await (const row of ds.stream(sql`SELECT ${1} AS id`)) {
        streamed.push(row);
      }

      expect(streamed).toStrictEqual(rows);
      expect(executeStatement).toHaveBeenCalledWith("SELECT ? AS id", {
        ordinalParameters: [1],
      });
      expect(operation.close).toHaveBeenCalledOnce();
    });

    it("should read the rows by chunks of chunkSize", async () => {
      const { ds, operation } = createDs(createFakeOperation({ rows }));
      await Array.fromAsync(ds.stream(sql`SELECT 1`, { chunkSize: 500 }));

      expect(operation.iterateRows).toHaveBeenCalledWith({ maxRows: 500 });
    });

    it("should release the statement on early exit", async () => {
      const { ds, operation } = createDs(createFakeOperation({ rows }));
      for await (const row of ds.stream(sql`SELECT 1`)) {
        expect(row).toStrictEqual(rows[0]);

        break;
      }

      expect(operation.close).toHaveBeenCalledOnce();
    });

    it("should throw a QueryFailed error, after the rows read", async () => {
      const cause = new Error("boom");
      const { ds, operation } = createDs(
        createFakeOperation({ rows, fetchError: cause })
      );
      const streamed: unknown[] = [];
      const error = await (async () => {
        try {
          for await (const row of ds.stream(sql`SELECT 1`)) {
            streamed.push(row);
          }
        } catch (error_) {
          return error_;
        }
        return undefined;
      })();

      expect(streamed).toStrictEqual(rows);
      expect(error).toBeInstanceOf(QErrors.QueryFailed);
      expect((error as Error).cause).toBe(cause);
      expect(operation.close).toHaveBeenCalledOnce();
    });

    it("should throw a QueryFailed error when the statement can't be submitted", async () => {
      const { ds } = createDs(undefined, new Error("connection closed"));

      await expect(Array.fromAsync(ds.stream(sql`SELECT 1`))).rejects.toThrow(
        QErrors.QueryFailed
      );
    });

    it("should throw an Aborted error when already aborted", async () => {
      const { ds, executeStatement } = createDs();
      const reason = new Error("stop");
      const error = await Array.fromAsync(
        ds.stream(sql`SELECT 1`, { signal: AbortSignal.abort(reason) })
      ).catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.Aborted);
      expect((error as Error).cause).toBe(reason);
      expect(executeStatement).not.toHaveBeenCalled();
    });

    it("should throw an Aborted error when aborted while the statement is closed", async () => {
      const controller = new AbortController();
      const operation = createFakeOperation({ rows });
      operation.close.mockImplementationOnce(async () => {
        controller.abort(new Error("late"));
        return {};
      });
      const { ds } = createDs(operation);
      const error = await Array.fromAsync(
        ds.stream(sql`SELECT 1`, { signal: controller.signal })
      ).catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.Aborted);
    });

    it("should stop and throw an Aborted error when aborted between rows", async () => {
      const { ds, operation } = createDs(createFakeOperation({ rows }));
      const controller = new AbortController();
      const streamed: unknown[] = [];
      const error = await (async () => {
        try {
          for await (const row of ds.stream(sql`SELECT 1`, {
            signal: controller.signal,
          })) {
            streamed.push(row);
            controller.abort(new Error("stop"));
          }
        } catch (error_) {
          return error_;
        }
        return undefined;
      })();

      expect(streamed).toHaveLength(1);
      expect(error).toBeInstanceOf(QErrors.Aborted);
      expect(operation.close).toHaveBeenCalledOnce();
    });
  });
});

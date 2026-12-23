import { setTimeout as sleep } from "node:timers/promises";

import { Kysely, SqliteDialect } from "kysely";
import type { SqliteDatabase } from "kysely";
import { describe, expect, it, vi } from "vitest";

import type { KyselyDatasourceDefaultOptions } from "../index.ts";
import { QErrors } from "../index.ts";
import { KyselyDatasource } from "./kysely-datasource.ts";

/** Returns one row for all the queries. SQLite can't cancel a query. */
const createFakeSqlite = (): SqliteDatabase => {
  return {
    prepare: () => {
      return {
        reader: true,
        all: () => [{ id: 1 }],
        run: () => {
          return { changes: 0, lastInsertRowid: 0 };
        },
        iterate: () => [{ id: 1 }].values(),
      };
    },
    close: () => undefined,
  };
};

/** Runs the queries whatever its connection provider is. */
const createExecutor = <T extends object>(methods: T) => {
  const executor = { ...methods, withConnectionProvider: () => executor };
  return executor as T & { withConnectionProvider: () => T };
};

const createStreamDatasource = (
  stream: () => AsyncGenerator<{ id: number }>,
  signal?: AbortSignal
) => {
  const logger = {
    debug: vi.fn<() => void>(),
    info: vi.fn<() => void>(),
    error: vi.fn<() => void>(),
    warn: vi.fn<() => void>(),
  };

  const query = {
    compile: vi
      .fn<() => { sql: string; parameters: unknown[] }>()
      .mockReturnValue({
        sql: "SELECT * FROM test",
        parameters: [],
      }),
    // never called: the datasource streams with its own executor
    stream: vi.fn<() => never>(),
  };

  // the executor yields the rows one by one
  const executorStream = vi.fn<
    (
      compiled: unknown,
      chunkSize: number,
      options?: { signal?: AbortSignal }
    ) => AsyncGenerator<{ rows: { id: number }[] }>
  >(async function* executorRows() {
    for await (const row of stream()) {
      yield { rows: [row] };
    }
  });

  const ds = new KyselyDatasource({
    connection: {} as never, // db is only used for compile which we mocked
    logger: logger as never,
  });

  // @ts-expect-error - access private to mock
  ds.db = { getExecutor: () => createExecutor({ stream: executorStream }) };

  return {
    logger,
    query,
    executorStream,
    stream: ds.stream(query as never, { name: "test-stream", signal }),
  };
};

const createQueryDatasource = (
  executeQuery: () => Promise<{ rows: unknown[] }>,
  params?: Pick<
    ConstructorParameters<typeof KyselyDatasource>[0],
    "defaultOptions" | "inflightQueryAbortStrategy"
  >
) => {
  const query = {
    compile: vi
      .fn<() => { sql: string; parameters: unknown[] }>()
      .mockReturnValue({ sql: "SELECT 1", parameters: [] }),
  };

  const logger = {
    debug: vi.fn<(message: string, properties?: unknown) => void>(),
    info: vi.fn<(message: string, properties?: unknown) => void>(),
    error: vi.fn<(message: string, properties?: unknown) => void>(),
    warn: vi.fn<(message: string, properties?: unknown) => void>(),
  };
  const ds = new KyselyDatasource({
    connection: {} as never,
    ...params,
    logger: logger as never,
  });

  const executeQueryMock = vi
    .fn<() => Promise<{ rows: unknown[] }>>()
    .mockImplementation(executeQuery);
  const executor = createExecutor({
    adapter: {},
    executeQuery: executeQueryMock,
  });
  // @ts-expect-error - access private to mock
  ds.db = { getExecutor: () => executor };

  return {
    ds,
    logger,
    query: query as never,
    executeQuery: executeQueryMock,
  };
};

describe(KyselyDatasource, () => {
  describe("query", () => {
    it("should keep the driver error as the error cause", async () => {
      const driverError = new Error("Incorrect syntax near 'FROM'.");
      const { ds, query } = createQueryDatasource(() =>
        Promise.reject(driverError)
      );

      const result = await ds.query(query);

      expect(result.error).toStrictEqual({
        message: "Incorrect syntax near 'FROM'.",
        code: "QUERY_FAILED",
        cause: driverError,
      });
      // Never serialized
      expect(result.toJsonifiable().error).toStrictEqual({
        message: "Incorrect syntax near 'FROM'.",
        code: "QUERY_FAILED",
      });
    });

    it("should return a query error when compilation fails", async () => {
      const compileError = new Error("Query compilation failed");
      const { ds, logger } = createQueryDatasource(() =>
        Promise.resolve({ rows: [] })
      );
      const query = {
        compile: vi.fn<() => never>(() => {
          throw compileError;
        }),
      };

      const result = await ds.query(query as never);

      expect(result.error).toStrictEqual({
        message: "Query compilation failed",
        code: "QUERY_FAILED",
        cause: compileError,
      });
      expect(result.meta.getSpans()).toHaveLength(0);
      expect(logger.error).toHaveBeenCalledOnce();
      await expect(ds.queryOrThrow(query as never)).rejects.toThrow(
        QErrors.QueryFailed
      );
    });

    it("should throw with the driver error as cause in queryOrThrow", async () => {
      const driverError = new Error("Incorrect syntax near 'FROM'.");
      const { ds, query } = createQueryDatasource(() =>
        Promise.reject(driverError)
      );

      await expect(ds.queryOrThrow(query)).rejects.toThrow(
        expect.objectContaining({
          message: "Query failed: Incorrect syntax near 'FROM'.",
          code: "QUERY_FAILED",
          statusCode: 500,
          cause: driverError,
        })
      );
      await expect(ds.queryOrThrow(query)).rejects.toThrow(QErrors.QueryFailed);
      await expect(ds.queryOneOrThrow(query)).rejects.toThrow(
        QErrors.QueryFailed
      );
    });

    it("should return an ABORTED error with the abort reason as cause", async () => {
      const controller = new AbortController();
      const reason = new DOMException("timed out", "TimeoutError");
      const { ds, query } = createQueryDatasource(() => {
        controller.abort(reason);
        return Promise.reject(new Error("driver aborted"));
      });

      const result = await ds.query(query, { signal: controller.signal });

      expect(result.error).toStrictEqual({
        message: "driver aborted",
        code: "ABORTED",
        cause: reason,
      });

      await expect(
        ds.queryOrThrow(query, { signal: controller.signal })
      ).rejects.toThrow(
        expect.objectContaining({
          message: "Query aborted: timed out",
          code: "ABORTED",
          statusCode: 504,
          cause: reason,
        })
      );
      await expect(
        ds.queryOneOrThrow(query, { signal: controller.signal })
      ).rejects.toThrow(QErrors.Aborted);
    });

    it("should pass the signal to kysely", async () => {
      const { ds, query, executeQuery } = createQueryDatasource(() =>
        Promise.resolve({ rows: [] })
      );
      const { signal } = new AbortController();

      await ds.query(query, { signal });

      expect(executeQuery).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
        signal,
      });
    });
  });

  describe("queryOne", () => {
    it("should return the row when exactly one matches", async () => {
      const { ds, query } = createQueryDatasource(() =>
        Promise.resolve({ rows: [{ id: 1 }] })
      );
      const { data, error } = await ds.queryOne(query);

      expect(error).toBeUndefined();
      expect(data).toStrictEqual({ id: 1 });
    });

    it("should return null when no row matches", async () => {
      const { ds, query } = createQueryDatasource(() =>
        Promise.resolve({ rows: [] })
      );
      const { data, error } = await ds.queryOne(query);

      expect(error).toBeUndefined();
      expect(data).toBeNull();
    });

    it("should return a TOO_MANY_RESULTS error when more than one row matches", async () => {
      const { ds, query } = createQueryDatasource(() =>
        Promise.resolve({ rows: [{ id: 1 }, { id: 2 }] })
      );
      const { error } = await ds.queryOne(query);

      expect(error?.code).toBe("TOO_MANY_RESULTS");
    });
  });

  describe("queryOneOrThrow", () => {
    it("should return the row when exactly one matches", async () => {
      const { ds, query } = createQueryDatasource(() =>
        Promise.resolve({ rows: [{ id: 1 }] })
      );
      const { data } = await ds.queryOneOrThrow(query);

      expect(data).toStrictEqual({ id: 1 });
    });

    it("should throw when no row matches", async () => {
      const { ds, query } = createQueryDatasource(() =>
        Promise.resolve({ rows: [] })
      );

      await expect(ds.queryOneOrThrow(query)).rejects.toThrow(
        expect.objectContaining({
          name: "QNoResultError",
          message: "Expected exactly one row, received none",
          code: "NO_RESULT",
        })
      );
    });

    it("should throw when more than one row matches", async () => {
      const { ds, query } = createQueryDatasource(() =>
        Promise.resolve({ rows: [{ id: 1 }, { id: 2 }] })
      );

      await expect(ds.queryOneOrThrow(query)).rejects.toThrow(
        expect.objectContaining({
          name: "QTooManyResultsError",
          message: "Expected exactly one row, received 2",
          code: "TOO_MANY_RESULTS",
          rowCount: 2,
        })
      );
    });

    it("should throw with the driver error as cause when the query fails", async () => {
      const driverError = new Error("Incorrect syntax near 'FROM'.");
      const { ds, query } = createQueryDatasource(() =>
        Promise.reject(driverError)
      );

      await expect(ds.queryOneOrThrow(query)).rejects.toThrow(
        expect.objectContaining({
          message: "Query failed: Incorrect syntax near 'FROM'.",
          cause: driverError,
        })
      );
    });
  });

  describe("queryOne logging", () => {
    it("should log more than one row as a warning", async () => {
      const { ds, logger, query } = createQueryDatasource(() =>
        Promise.resolve({ rows: [{ id: 1 }, { id: 2 }] })
      );
      await ds.queryOne(query, { name: "getBrand" });

      expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
        'Query "{queryName}" expected one row, received {rowCount}',
        expect.objectContaining({
          queryName: "getBrand",
          source: "kysely",
          method: "queryOne",
          sql: "SELECT 1",
          rowCount: 2,
        })
      );
    });

    it("should log no row at debug level", async () => {
      const { ds, logger, query } = createQueryDatasource(() =>
        Promise.resolve({ rows: [] })
      );

      await expect(ds.queryOne(query)).resolves.toMatchObject({
        data: null,
      });
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.debug).toHaveBeenCalledWith(
        'Query "{queryName}" returned no row',
        expect.objectContaining({ method: "queryOne", rowCount: 0 })
      );
    });

    it("should not log row counts when the query fails", async () => {
      const { ds, logger, query } = createQueryDatasource(() =>
        Promise.reject(new Error("driver error"))
      );
      await ds.queryOne(query);

      expect(logger.error).toHaveBeenCalledOnce();
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.debug).toHaveBeenCalledOnce(); // "Executing query" only
    });

    it("should log nothing more when exactly one row matches", async () => {
      const { ds, logger, query } = createQueryDatasource(() =>
        Promise.resolve({ rows: [{ id: 1 }] })
      );
      await ds.queryOneOrThrow(query);

      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.debug).toHaveBeenCalledOnce(); // "Executing query" only
    });

    it("should still log when a custom error replaces the default one", async () => {
      const { ds, logger, query } = createQueryDatasource(() =>
        Promise.resolve({ rows: [{ id: 1 }, { id: 2 }] })
      );

      await expect(
        ds.queryOneOrThrow(query, {
          onTooManyResults: () => new Error("custom"),
        })
      ).rejects.toThrow("custom");
      expect(logger.warn).toHaveBeenCalledOnce();
    });
  });

  describe("queryOneOrThrow defaultValue", () => {
    it("should return the default value when no row matches", async () => {
      const { ds, query } = createQueryDatasource(
        () => Promise.resolve({ rows: [] }),
        {
          defaultOptions: {
            queryOneOrThrow: {
              onNoResult: () => new Error("default not found"),
            },
          },
        }
      );
      const defaultRow = { id: 0 };
      const { data } = await ds.queryOneOrThrow(query, {
        defaultValue: defaultRow,
      });

      expect(data).toBe(defaultRow);
    });

    it("should return the row when one matches", async () => {
      const { ds, query } = createQueryDatasource(() =>
        Promise.resolve({ rows: [{ id: 1 }] })
      );
      const { data } = await ds.queryOneOrThrow(query, { defaultValue: null });

      expect(data).toStrictEqual({ id: 1 });
    });

    it("should still throw when more than one row matches", async () => {
      const { ds, query } = createQueryDatasource(() =>
        Promise.resolve({ rows: [{ id: 1 }, { id: 2 }] })
      );

      await expect(
        ds.queryOneOrThrow(query, { defaultValue: null })
      ).rejects.toThrow(
        expect.objectContaining({ name: "QTooManyResultsError" })
      );
    });
  });

  describe("defaultOptions.queryOneOrThrow", () => {
    const defaultOptions: KyselyDatasourceDefaultOptions = {
      queryOneOrThrow: {
        onNoResult: ({ error }) =>
          new Error("default not found", { cause: error }),
        onTooManyResults: ({ rowCount }) =>
          new Error(`default got ${rowCount}`),
      },
    };

    it("should throw the datasource default errors", async () => {
      const { ds: noneDs, query } = createQueryDatasource(
        () => Promise.resolve({ rows: [] }),
        { defaultOptions }
      );

      await expect(noneDs.queryOneOrThrow(query)).rejects.toThrow(
        expect.objectContaining({
          message: "default not found",
          cause: expect.objectContaining({ code: "NO_RESULT" }),
        })
      );
      // No row is not an error for queryOne()
      await expect(noneDs.queryOne(query)).resolves.toMatchObject({
        data: null,
      });

      const { ds: manyDs } = createQueryDatasource(
        () => Promise.resolve({ rows: [{ id: 1 }, { id: 2 }] }),
        { defaultOptions }
      );

      await expect(manyDs.queryOneOrThrow(query)).rejects.toThrow(
        "default got 2"
      );
      // Not used by queryOne(), which never throws
      await expect(manyDs.queryOne(query)).resolves.toMatchObject({
        error: { code: "TOO_MANY_RESULTS" },
      });
    });

    it("should let query options override the datasource defaults", async () => {
      const { ds, query } = createQueryDatasource(
        () => Promise.resolve({ rows: [] }),
        { defaultOptions }
      );

      await expect(
        ds.queryOneOrThrow(query, {
          onNoResult: () => new Error("query not found"),
        })
      ).rejects.toThrow("query not found");
    });
  });

  describe("onError", () => {
    const failing = () => Promise.reject(new Error("driver error"));

    it("should throw the onError error on query failure", async () => {
      const { ds, query } = createQueryDatasource(failing);
      const onError = ({ error }: { error: Error }) =>
        new Error("custom", { cause: error });

      await expect(ds.queryOrThrow(query, { onError })).rejects.toThrow(
        expect.objectContaining({
          message: "custom",
          cause: expect.any(QErrors.QueryFailed),
        })
      );
      await expect(ds.queryOneOrThrow(query, { onError })).rejects.toThrow(
        expect.objectContaining({
          message: "custom",
          cause: expect.any(QErrors.QueryFailed),
        })
      );
    });

    it("should use the datasource defaults of the named method only", async () => {
      const { ds, query } = createQueryDatasource(failing, {
        defaultOptions: {
          queryOrThrow: { onError: () => new Error("queryOrThrow default") },
          queryOneOrThrow: {
            onError: () => new Error("queryOneOrThrow default"),
          },
        },
      });

      await expect(ds.queryOrThrow(query)).rejects.toThrow(
        "queryOrThrow default"
      );
      await expect(ds.queryOneOrThrow(query)).rejects.toThrow(
        "queryOneOrThrow default"
      );
      await expect(
        ds.queryOrThrow(query, { onError: () => new Error("option") })
      ).rejects.toThrow("option");
    });

    it("should not use onError for the row count errors", async () => {
      const { ds, query } = createQueryDatasource(() =>
        Promise.resolve({ rows: [] })
      );

      await expect(
        ds.queryOneOrThrow(query, { onError: () => new Error("custom") })
      ).rejects.toThrow(QErrors.NoResult);
    });
  });

  describe("timeout", () => {
    const createSlowDatasource = (
      defaultOptions?: ConstructorParameters<
        typeof KyselyDatasource
      >[0]["defaultOptions"]
    ) => {
      const fake = createQueryDatasource(
        () => Promise.resolve({ rows: [] }),
        defaultOptions === undefined ? {} : { defaultOptions }
      );
      // like Kysely: rejects with the abort reason
      fake.executeQuery.mockImplementation(async (...args: unknown[]) => {
        const { signal } = args[1] as { signal?: AbortSignal };
        await sleep(200, undefined, signal === undefined ? {} : { signal });
        return { rows: [] };
      });
      return fake;
    };
    const timeoutError = {
      code: "ABORTED",
      cause: expect.objectContaining({ name: "TimeoutError" }),
    };

    it("should abort after the timeout of the query or the default one", async () => {
      const { ds, query } = createSlowDatasource();
      const withDefault = createSlowDatasource({ query: { timeout: 10 } });

      const byOption = await ds.query(query, { timeout: 10 });
      const byDefault = await withDefault.ds.query(withDefault.query);

      expect(byOption.error).toMatchObject(timeoutError);
      expect(byDefault.error).toMatchObject(timeoutError);
    });

    it("should not run the query when already aborted", async () => {
      const { ds, query, executeQuery } = createSlowDatasource();

      const { error } = await ds.query(query, { signal: AbortSignal.abort() });

      expect(error?.code).toBe("ABORTED");
      expect(executeQuery).not.toHaveBeenCalled();
    });

    it("should run the query when the dialect can't cancel it", async () => {
      const warn = vi.fn<(message: string) => void>();
      const sqlite = new Kysely<{ brand: { id: number } }>({
        dialect: new SqliteDialect({ database: createFakeSqlite() }),
      });
      const ds = new KyselyDatasource({
        connection: sqlite,
        defaultOptions: {
          query: {
            timeout: 5000,
            inflightQueryAbortStrategy: "cancel query",
          },
        },
        logger: {
          debug: vi.fn<() => void>(),
          info: vi.fn<() => void>(),
          error: vi.fn<() => void>(),
          warn,
        } as never,
      });
      const query = ds.queryBuilder.selectFrom("brand").select("id");

      const { data, error } = await ds.query(query);
      const second = await ds.query(query);

      expect(error).toBeUndefined();
      expect(data).toStrictEqual([{ id: 1 }]);
      expect(second.data).toStrictEqual([{ id: 1 }]);
      // only warns once
      expect(warn).toHaveBeenCalledOnce();
    });

    it.for([
      ["the query runs", 5000, undefined, 150],
      ["the query times out", 100, "ABORTED", 70],
    ] as const)(
      "should count both waits when the dialect refuses the strategy and %s",
      async ([_name, timeout, code, minAcquireTimeMs]) => {
        const db = new Kysely<{ brand: { id: number } }>({
          // has a single connection
          dialect: new SqliteDialect({ database: createFakeSqlite() }),
        });
        const ds = new KyselyDatasource({ connection: db });
        const hold = async (ms: number) => {
          await db.connection().execute(async () => {
            await sleep(ms);
          });
        };
        const first = hold(60);
        const querying = ds.query(
          ds.queryBuilder.selectFrom("brand").select("id"),
          { timeout, inflightQueryAbortStrategy: "cancel query" }
        );
        await sleep(5);
        // gets the connection between the refusal and the query
        const second = hold(120);
        const { error, meta } = await querying;
        await Promise.all([first, second]);
        const [span] = meta.getSpansByType("sql");

        expect(error?.code).toBe(code);
        // it never ran when it times out
        expect(span?.timeMs).toBeLessThan(code === undefined ? 60 : 1);
        // more than the second wait alone (120ms, or the 40ms left of the
        // timeout), with room for the time to compile the query: not a wait
        expect(span?.acquireTimeMs).toBeGreaterThanOrEqual(minAcquireTimeMs);
      }
    );

    it("should not run a query aborted while it waits for a connection", async () => {
      const prepared: string[] = [];
      const sqlite = createFakeSqlite();
      const db = new Kysely<{ brand: { id: number } }>({
        // has a single connection
        dialect: new SqliteDialect({
          database: {
            ...sqlite,
            prepare: (text) => {
              prepared.push(text);
              return sqlite.prepare(text);
            },
          },
        }),
      });
      const ds = new KyselyDatasource({ connection: db });
      const started = Promise.withResolvers<undefined>();
      const release = Promise.withResolvers<undefined>();
      const holding = ds.transaction(async () => {
        started.resolve(undefined);
        await release.promise;
      });
      await started.promise;
      const insert = db.insertInto("brand").values({ id: 1 });
      const stream = ds.stream(db.selectFrom("brand").selectAll(), {
        timeout: 10,
      });
      const [query, streamed] = await Promise.all([
        ds.query(insert, { timeout: 10 }),
        Promise.allSettled([stream.next()]),
      ]);
      release.resolve(undefined);
      await holding;
      const next = await ds.query(db.deleteFrom("brand"));

      expect(query.error).toMatchObject(timeoutError);
      // it only waited
      expect(query.meta.getLatestSpan()).toMatchObject({
        timeMs: 0,
        acquireTimeMs: expect.any(Number) as unknown,
      });
      expect(streamed).toMatchObject([
        { status: "rejected", reason: timeoutError },
      ]);
      expect(next.error).toBeUndefined();
      expect(prepared).toStrictEqual([
        "begin",
        "commit",
        'delete from "brand"',
      ]);
    });

    it("should prefer the timeout of the query, Infinity disables the default", async () => {
      const { ds, query } = createSlowDatasource({ query: { timeout: 10 } });

      const { error } = await ds.query(query, { timeout: Infinity });

      expect(error).toBeUndefined();
    });

    it("should still abort with the custom signal", async () => {
      const { ds, query } = createSlowDatasource({
        query: { timeout: 60_000 },
      });
      const reason = new Error("client left");

      const { error } = await ds.query(query, {
        signal: AbortSignal.abort(reason),
      });

      expect(error?.code).toBe("ABORTED");
    });

    it("should return an error for an invalid timeout, and throw for a default", async () => {
      const { ds, query } = createSlowDatasource();

      const { error } = await ds.query(query, { timeout: Number.NaN });

      expect(error?.code).toBe("QUERY_FAILED");
      expect(() => createSlowDatasource({ stream: { timeout: -1 } })).toThrow(
        /Invalid timeout '-1'/
      );
    });

    it.each(["query", "transaction"] as const)(
      "should refuse an invalid default retry (%s)",
      (kind) => {
        expect(() =>
          createSlowDatasource({ [kind]: { retry: { maxAttempts: 0 } } })
        ).toThrow("retry.maxAttempts must be a positive integer, got 0");
      }
    );
  });

  describe("stream timeout", () => {
    const createStalledDatasource = (
      defaultOptions?: ConstructorParameters<
        typeof KyselyDatasource
      >[0]["defaultOptions"]
    ) => {
      const stalled = Promise.withResolvers<undefined>();
      const ds = new KyselyDatasource({
        connection: {} as never,
        ...(defaultOptions === undefined ? {} : { defaultOptions }),
      });
      // ignores the signal, like a query waiting for its turn in a transaction
      // @ts-expect-error - access private to mock
      ds.db = {
        getExecutor: () =>
          createExecutor({
            async *stream() {
              yield { rows: [{ id: 1 }] };
              await stalled.promise;
              yield { rows: [{ id: 2 }] };
            },
          }),
      };
      const query = {
        compile: () => {
          return { sql: "SELECT 1", parameters: [] };
        },
        stream: vi.fn<() => never>(),
      } as never;
      return { ds, query, end: () => stalled.resolve(undefined) };
    };
    const timeoutError = {
      code: "ABORTED",
      cause: expect.objectContaining({ name: "TimeoutError" }),
    };

    it("should stop waiting for a stalled read, by option or by default", async () => {
      const byOption = createStalledDatasource();
      const byDefault = createStalledDatasource({ stream: { timeout: 100 } });

      await expect(
        Array.fromAsync(byOption.ds.stream(byOption.query, { timeout: 100 }))
      ).rejects.toMatchObject(timeoutError);
      await expect(
        Array.fromAsync(byDefault.ds.stream(byDefault.query))
      ).rejects.toMatchObject(timeoutError);
    });

    it("should not use the default timeout of the queries", async () => {
      const { ds, query, end } = createStalledDatasource({
        query: { timeout: 1 },
      });
      const rows = Array.fromAsync(ds.stream(query));
      await sleep(30);
      end();

      await expect(rows).resolves.toStrictEqual([{ id: 1 }, { id: 2 }]);
    });
  });

  describe("inflightQueryAbortStrategy", () => {
    it("should use the datasource strategy for all query methods", async () => {
      const { ds, query, executeQuery } = createQueryDatasource(
        () => Promise.resolve({ rows: [{ id: 1 }] }),
        {
          defaultOptions: {
            query: { inflightQueryAbortStrategy: "cancel query" },
          },
        }
      );
      const { signal } = new AbortController();

      await ds.queryOrThrow(query, { signal });
      await ds.queryOne(query, { signal });
      await ds.queryOneOrThrow(query, { signal });

      expect(executeQuery).toHaveBeenCalledTimes(3);

      for (const call of executeQuery.mock.calls) {
        expect(call).toStrictEqual([
          expect.anything(),
          { signal, inflightQueryAbortStrategy: "cancel query" },
        ]);
      }
    });

    it("should support the deprecated inflightQueryAbortStrategy param", async () => {
      const { ds, query, executeQuery } = createQueryDatasource(
        () => Promise.resolve({ rows: [] }),
        // oxlint-disable-next-line typescript/no-deprecated -- testing the alias
        { inflightQueryAbortStrategy: "kill session" }
      );
      const { signal } = new AbortController();

      await ds.query(query, { signal });

      expect(executeQuery).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
        signal,
        inflightQueryAbortStrategy: "kill session",
      });
    });

    it("should prefer defaultOptions over the deprecated param", async () => {
      const { ds, query, executeQuery } = createQueryDatasource(
        () => Promise.resolve({ rows: [] }),
        {
          // oxlint-disable-next-line typescript/no-deprecated -- testing the alias
          inflightQueryAbortStrategy: "kill session",
          defaultOptions: {
            query: { inflightQueryAbortStrategy: "cancel query" },
          },
        }
      );
      const { signal } = new AbortController();

      await ds.query(query, { signal });

      expect(executeQuery).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
        signal,
        inflightQueryAbortStrategy: "cancel query",
      });
    });

    it("should use the datasource strategy", async () => {
      const { ds, query, executeQuery } = createQueryDatasource(
        () => Promise.resolve({ rows: [] }),
        {
          defaultOptions: {
            query: { inflightQueryAbortStrategy: "cancel query" },
          },
        }
      );
      const { signal } = new AbortController();

      await ds.query(query, { signal });

      expect(executeQuery).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
        signal,
        inflightQueryAbortStrategy: "cancel query",
      });
    });

    it("should let a query override the datasource strategy", async () => {
      const { ds, query, executeQuery } = createQueryDatasource(
        () => Promise.resolve({ rows: [] }),
        {
          defaultOptions: {
            query: { inflightQueryAbortStrategy: "cancel query" },
          },
        }
      );
      const { signal } = new AbortController();

      await ds.query(query, {
        signal,
        inflightQueryAbortStrategy: "ignore query",
      });

      expect(executeQuery).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
        signal,
        inflightQueryAbortStrategy: "ignore query",
      });
    });
  });

  describe("logParams", () => {
    it("should leave the params out of the logs when disabled", async () => {
      const secret = "secret-value";
      const logger = {
        debug: vi.fn<() => void>(),
        info: vi.fn<() => void>(),
        error: vi.fn<() => void>(),
        warn: vi.fn<() => void>(),
      };
      const query = {
        compile: vi
          .fn<() => { sql: string; parameters: unknown[] }>()
          .mockReturnValue({ sql: "SELECT @1 as v", parameters: [secret] }),
        stream: vi.fn<() => never>(),
      };
      const ds = new KyselyDatasource({
        connection: {} as never,
        logger: logger as never,
        logParams: false,
      });
      // @ts-expect-error - access private to mock
      ds.db = {
        getExecutor: () =>
          createExecutor({
            adapter: {},
            executeQuery: vi
              .fn<() => Promise<{ rows: unknown[] }>>()
              .mockResolvedValue({ rows: [{ v: secret }] }),
            async *stream() {
              yield { rows: [{ v: secret }] };
            },
          }),
      };

      const { meta } = await ds.queryOrThrow(query as never);
      await Array.fromAsync(ds.stream(query as never));

      const logged = [
        ...logger.debug.mock.calls,
        ...logger.info.mock.calls,
      ] as unknown[][];

      expect(logged).toHaveLength(4);

      for (const [, properties] of logged) {
        expect(properties).not.toHaveProperty("params");
      }

      expect(JSON.stringify(logged)).not.toContain(secret);
      // Still available in the result meta
      expect(meta.getSpans()[0]).toMatchObject({ params: [secret] });
    });
  });

  describe("stream", () => {
    it("should pass the chunkSize and signal to the datasource executor", async () => {
      const { signal } = new AbortController();
      const { query, executorStream, stream } = createStreamDatasource(
        async function* rows() {
          yield { id: 1 };
        },
        signal
      );

      await Array.fromAsync(stream);

      expect(executorStream).toHaveBeenCalledExactlyOnceWith(
        { sql: "SELECT * FROM test", parameters: [] },
        100,
        { signal }
      );
      // not the executor of the builder (ie: outside the transaction)
      expect(query.stream).not.toHaveBeenCalled();
    });

    it("should log the execution once the stream is fully consumed", async () => {
      const { logger, stream } = createStreamDatasource(async function* rows() {
        yield { id: 1 };
        yield { id: 2 };
        yield { id: 3 };
      });

      await expect(Array.fromAsync(stream)).resolves.toStrictEqual([
        { id: 1 },
        { id: 2 },
        { id: 3 },
      ]);

      expect(logger.info).toHaveBeenCalledExactlyOnceWith(
        'Streaming query "{queryName}" executed in {timeMs}ms, streamed {affectedRows} row(s)',
        expect.objectContaining({ affectedRows: 3 })
      );
      expect(logger.error).not.toHaveBeenCalled();
    });

    it("should log the execution even if the stream is partially consumed", async () => {
      const { logger, stream } = createStreamDatasource(async function* rows() {
        yield { id: 1 };
        yield { id: 2 };
        yield { id: 3 };
      });

      // Partially consume the stream
      const first = await stream.next();

      expect(first.value).toStrictEqual({ id: 1 });

      // Stop here and trigger generator return
      expect.assert(typeof stream.return === "function");

      await stream.return();

      expect(logger.info).toHaveBeenCalledExactlyOnceWith(
        'Streaming query "{queryName}" executed in {timeMs}ms, streamed {affectedRows} row(s)',
        expect.objectContaining({ affectedRows: 1 })
      );
    });

    it("should only log the error when the stream fails", async () => {
      const failure = new Error("Connection lost");
      const { logger, stream } = createStreamDatasource(async function* rows() {
        yield { id: 1 };
        throw failure;
      });

      await expect(Array.fromAsync(stream)).rejects.toThrow(
        expect.objectContaining({
          message: "Query failed: Connection lost",
          code: "QUERY_FAILED",
          cause: failure,
        })
      );

      expect(logger.error).toHaveBeenCalledExactlyOnceWith(
        'Streaming query "{queryName}" failed: {errorMessage}',
        expect.objectContaining({
          queryName: "test-stream",
          errorMessage: "Connection lost",
          affectedRows: 1,
        })
      );
      expect(logger.info).not.toHaveBeenCalled();
    });

    it("should throw a QErrors.Aborted when aborted", async () => {
      const controller = new AbortController();
      const { stream } = createStreamDatasource(async function* rows() {
        yield { id: 1 };
        controller.abort();
        throw new Error("Stream aborted");
      }, controller.signal);

      await expect(Array.fromAsync(stream)).rejects.toThrow(
        expect.objectContaining({
          message: "Query aborted: Stream aborted",
          code: "ABORTED",
          statusCode: 499,
          cause: expect.objectContaining({ name: "AbortError" }),
        })
      );
    });

    it("should not wait for a close that never ends once aborted", async () => {
      const controller = new AbortController();
      async function* rows() {
        try {
          yield { id: 1 };
          yield { id: 2 };
        } finally {
          // the database doesn't answer anymore
          await Promise.withResolvers<never>().promise;
        }
      }
      const paused = createStreamDatasource(rows, controller.signal);
      const left = createStreamDatasource(rows, controller.signal);
      const reason = new Error("client left");
      const read: unknown[] = [];

      const reading = (async () => {
        for await (const row of paused.stream) {
          read.push(row);
          controller.abort(reason);
        }
      })();
      const leaving = (async () => {
        for await (const row of left.stream) {
          read.push(row);
          break;
        }
      })();

      await expect(
        Promise.race([
          Promise.allSettled([reading, leaving]),
          sleep(1000, "stuck"),
        ])
      ).resolves.toMatchObject([
        { status: "rejected", reason: { code: "ABORTED", cause: reason } },
        // it had what it needed
        { status: "fulfilled" },
      ]);
      expect(read).toStrictEqual([{ id: 1 }, { id: 1 }]);
    });
  });
});

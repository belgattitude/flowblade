import {
  type AsyncQResult,
  type DatasourceDefaultOptions,
  type DatasourceFeatures,
  type DatasourceInterface,
  QErrors,
  QMeta,
  type QMetaSqlSpan,
  type QueryOneOrThrowOptions,
  type QueryOneQError,
  type QueryOptions,
  type QueryOrThrowOptions,
  type QueryQError,
  type QueryStreamOptions,
  type RetryableQueryOptions,
  type SavepointOptions,
  type SavepointOrThrowOptions,
  type TransactionalDatasourceInterface,
  type TransactionIsolationLevel,
  type TransactionOptions,
  type TransactionOrThrowOptions,
  type TransactionQError,
  type TransactionSavepointInterface,
  type TransactionScopeInterface,
} from "@flowblade/core";
import {
  assertValidDefaultRetry,
  assertValidDefaultTimeouts,
  createQResultSuccess,
  createQueryFailure,
  createQuerySignal,
  createQueryTimer,
  createSavepointName,
  createSpanLogger,
  createSqlSpan,
  getDataOrThrow,
  getErrorMessage,
  getOneRowOrThrow,
  getSqlTransactionFeatures,
  isDriverTransactionConflict,
  type QueryAttempt,
  runQueryWithRetry,
  runSavepoint,
  runTransaction,
  settleAfterAbort,
  type SpanLogger,
  toOneRowQResult,
  type TransactionBeginContext,
} from "@flowblade/core/datasource";
import type { CompiledSql, SqlTag } from "@flowblade/sql-tag";
import type { Logger } from "@logtape/logtape";
import type { SQL } from "bun";

import {
  acquireConnection,
  type BunSqlLease,
} from "../internal/acquire-connection.ts";
import { assertBunVersion } from "../internal/assert-bun-version.ts";
import { createBunSqlColumnModel } from "../internal/create-bun-sql-column-model.ts";
import {
  type BunSqlDatabase,
  getBunSqlDatabase,
} from "../internal/get-bun-sql-database.ts";
import { getSafeBunSqlErrorMessage } from "../internal/get-safe-bun-sql-error-message.ts";
import { holdMutex, type MutexHold } from "../internal/hold-mutex.ts";
import { Mutex } from "../internal/mutex.ts";
import {
  assertNotRolledBack,
  runInSqliteTransaction,
  type SqliteTransactionState,
} from "../internal/run-in-sqlite-transaction.ts";
import { type BunSqlResult, runStatement } from "../internal/run-statement.ts";
import { bunSqlDefaultLogtapeLogger } from "../logger/bun-sql-default-logtape-logger.ts";

export type BunSqlDatasourceParams = {
  /**
   * The connection to Postgres, or to a SQLite database in memory, created with
   * `new SQL()` of Bun. Closing it is up to you.
   */
  connection: SQL;
  /**
   * Optional logtape/logger to use for logging.
   * If not provided, a default logger will be used.
   * @see {@link https://github.com/logtape/logtape}
   */
  logger?: Logger;
  /**
   * Whether to include the query params in the logs, set to `false`
   * when they might contain sensitive data. The error messages of the database
   * are then replaced by their code, as they can quote a value.
   *
   * Params are still available in the result meta (QMeta spans).
   *
   * @default true
   */
  logParams?: boolean;
  /**
   * Whether an error of the database is a conflict with a concurrent
   * transaction (serialization failure, deadlock): reported as a
   * "TRANSACTION_CONFLICT" error by `transaction()`, and as a "QUERY_CONFLICT" by
   * the queries run outside of a transaction. Both are retried with the `retry`
   * option.
   *
   * Defaults to recognize the ones of Postgres ("40001", "40P01").
   *
   * @example
   * ```typescript
   * import { SQL } from "bun";
   *
   * // ie: also retry when a lock can't be obtained (NOWAIT)
   * isTransactionConflict: (error) =>
   *   error instanceof SQL.PostgresError &&
   *   ["40001", "40P01", "55P03"].includes(error.errno ?? ""),
   * ```
   */
  isTransactionConflict?: (error: unknown) => boolean;
  /**
   * Default options, keyed by method name, the options passed per query win
   * (`query` timeout, `queryOrThrow`, `queryOneOrThrow` error factories, the
   * `query` and `transaction` retry policies).
   *
   * @example
   * ```typescript
   * defaultOptions: {
   *   // Also used by queryOrThrow(), queryOne() and queryOneOrThrow()
   *   query: {
   *     timeout: 30_000, // 30 seconds
   *     // Run the conflicting queries again, up to 3 attempts
   *     retry: { maxAttempts: 3 },
   *   },
   * }
   * ```
   */
  defaultOptions?: BunSqlDatasourceDefaultOptions;
};

/**
 * Options of `query()`, and of the methods running it.
 */
export type BunSqlQueryOptions = QueryOptions &
  RetryableQueryOptions & {
    /**
     * Whether the result metadata contains a `QColumnModel` (`meta.columnModel`),
     * on Postgres.
     *
     * Defaults to the datasource `defaultOptions.query.includeColumns`, then to
     * `true`.
     */
    includeColumns?: boolean;
  };

/**
 * Datasource default options of the `BunSqlDatasource`: the core defaults plus
 * the `query()` options.
 */
export type BunSqlDatasourceDefaultOptions = DatasourceDefaultOptions & {
  /**
   * Default options of `query()`, also used by the methods running it
   * (`queryOrThrow()`, `queryOne()` and `queryOneOrThrow()`).
   */
  query?: Pick<BunSqlQueryOptions, "includeColumns" | "retry">;
};

/**
 * How `runQuery()` runs one attempt of a query.
 */
type RunQueryContext = Partial<QueryAttempt> & {
  /**
   * The signal of the query, its `timeout` included.
   *
   * @throws {RangeError} when an option is invalid
   */
  getSignal: () => AbortSignal | undefined;
};

type BunSqlTransactionContext = TransactionBeginContext & {
  signal: AbortSignal | undefined;
  /** The connection of the transaction */
  client: SQL;
  /** Running queries of the transaction, its savepoints included */
  pending: Set<Promise<unknown>>;
  /** Held by the query being sent, or by the open savepoint until its end */
  turn: Mutex;
  sqlite: SqliteTransactionState;
};

/**
 * Datasource received by the `transaction()` / `transactionOrThrow()`
 * callbacks: a `BunSqlDatasource` running its queries in the transaction,
 * plus `rollback()` and the savepoints (`savepoint()` /
 * `savepointOrThrow()`). Nested transactions aren't supported, use a
 * savepoint.
 */
export type BunSqlTransactionDatasource = Omit<
  BunSqlDatasource,
  "transaction" | "transactionOrThrow"
> &
  TransactionScopeInterface &
  TransactionSavepointInterface<BunSqlTransactionDatasource>;

/**
 * @throws {TypeError} when it isn't a query of the `sql` tag of Flowblade
 */
const compileQuery = (
  query: SqlTag<unknown>,
  database: BunSqlDatabase
): CompiledSql => {
  // Bun also has a `sql` tag
  if (typeof (query as Partial<SqlTag<unknown>>).compile !== "function") {
    throw new TypeError(
      "Expected a query of the `sql` tag of @flowblade/source-bun-sql (not the one of Bun)"
    );
  }
  return query.compile({ dialect: database });
};

/**
 * @throws {Error} when the database doesn't have this isolation level
 */
const getBeginStatement = (
  database: BunSqlDatabase,
  { isolationLevel, accessMode }: TransactionOptions
): string => {
  const features = getSqlTransactionFeatures(database);
  let statement = "BEGIN";
  if (isolationLevel !== undefined) {
    // also checked for the callers without types: it's part of the statement
    if (!features.isolationLevels.includes(isolationLevel)) {
      throw new Error(
        `The isolation level '${isolationLevel satisfies TransactionIsolationLevel}' isn't supported by ${database === "sqlite" ? "SQLite, its transactions are always serializable" : "Postgres"}`
      );
    }
    statement += ` ISOLATION LEVEL ${isolationLevel.toUpperCase()}`;
  }
  if (features.accessMode && accessMode !== undefined) {
    statement += accessMode === "read only" ? " READ ONLY" : " READ WRITE";
  }
  return statement;
};

/**
 * Datasource for `Bun.sql`, the database client of Bun: Postgres, and SQLite in
 * memory. Runs on Bun 1.5 or newer only.
 *
 * Queries are written with the `sql` tag of `@flowblade/sql-tag`, exported by
 * this package. It isn't the one of Bun, which runs the query itself. The values
 * are sent as parameters, never interpolated in the SQL.
 *
 * @example
 * ```typescript
 * import { SQL } from "bun";
 * import { BunSqlDatasource, sql } from "@flowblade/source-bun-sql";
 *
 * const ds = new BunSqlDatasource({
 *   connection: new SQL(process.env.DATABASE_URL!),
 * });
 *
 * const { data, error } = await ds.query(
 *   sql<{ id: number; name: string }>`SELECT id, name FROM product`
 * );
 * ```
 */
export class BunSqlDatasource
  implements
    DatasourceInterface,
    TransactionalDatasourceInterface<BunSqlTransactionDatasource>
{
  private readonly connection: SQL;
  private readonly database: BunSqlDatabase;
  private readonly logger: Logger;
  private readonly logParams: boolean;
  private readonly spanLogger: SpanLogger;
  private readonly defaultOptions: BunSqlDatasourceDefaultOptions;
  private readonly isTransactionConflict: (error: unknown) => boolean;
  /**
   * Transaction datasource only: its connection and signal, and the reporting of
   * its queries to `runTransaction()` (spans, failed queries prevent the commit).
   */
  protected transactionContext: BunSqlTransactionContext | undefined;

  /**
   * @throws {Error} when it doesn't run on Bun 1.5 or newer
   * @throws {TypeError} when the database of the connection isn't supported
   * @throws {RangeError} when a default option is invalid
   */
  constructor(params: BunSqlDatasourceParams) {
    assertBunVersion();
    assertValidDefaultTimeouts(params.defaultOptions);
    assertValidDefaultRetry(params.defaultOptions);
    this.connection = params.connection;
    this.database = getBunSqlDatabase(params.connection);
    this.logger = params.logger ?? bunSqlDefaultLogtapeLogger;
    this.logParams = params.logParams ?? true;
    this.spanLogger = createSpanLogger({
      logger: this.logger,
      source: "bun-sql",
      logParams: this.logParams,
    });
    const { isTransactionConflict = isDriverTransactionConflict } = params;
    this.isTransactionConflict = (error) => {
      try {
        return isTransactionConflict(error);
      } catch (predicateError) {
        // query() and transaction() never throw
        this.logger.warn(
          "isTransactionConflict failed, the error isn't seen as a conflict: {errorMessage}",
          // often the driver error itself, thrown again
          { errorMessage: this.getErrorMessage(predicateError) }
        );
        return false;
      }
    };
    this.defaultOptions = params.defaultOptions ?? {};
  }

  /**
   * What the datasource supports, according to its database.
   *
   * @example
   * ```typescript
   * ds.features.isolationLevels; // [] on SQLite
   * ds.features.streaming; // false
   * ```
   */
  get features(): DatasourceFeatures {
    const isPostgres = this.database === "postgres";
    const isInTransaction = this.transactionContext !== undefined;
    return {
      ...getSqlTransactionFeatures(this.database),
      transactions: !isInTransaction,
      savepoints: true,
      queryRetry: !isInTransaction,
      queryCancellation: isPostgres,
      streaming: false,
      streamCancellation: false,
      columnModel: isPostgres,
    };
  }

  /**
   * Return the underlying `Bun.sql` connection: in a transaction callback, the
   * client of the transaction.
   *
   * Warning: using the underlying driver connection isn't recommended
   *          and not covered by api stability. Use at your own risks. On SQLite,
   *          what it runs is part of the transaction open at this time, if any.
   */
  getConnection = (): SQL => this.transactionContext?.client ?? this.connection;

  /**
   * Run a query and return a QResult object.
   *
   * It never throws: when the query fails, `error` holds a QError (message,
   * `code` "QUERY_FAILED" and the driver error as `cause`, or `code`
   * "ABORTED" and the abort reason as `cause`) and `data` is undefined.
   * A deadlock or a serialization failure outside of a transaction has the `code`
   * "QUERY_CONFLICT" (the driver error as `cause`): the query can run again,
   * see the `retry` option.
   * `meta` is always present (sql, params, timing, affected rows...).
   *
   * On Postgres, a query still running when its `signal` aborts, or after its
   * `timeout`, is stopped on the database. A query on SQLite blocks the thread:
   * they only stop the wait for the end of a transaction.
   *
   * Use `queryOrThrow()` to get the rows directly and throw on error instead.
   *
   * @example
   * ```typescript
   * import { BunSqlDatasource, sql } from "@flowblade/source-bun-sql";
   *
   * const ds = new BunSqlDatasource({ connection });
   *
   * const { data, error, meta } = await ds.query(
   *   sql<{ id: number }>`SELECT id FROM product WHERE brand = ${brand}`,
   *   { name: "getProducts", timeout: 30_000 }
   * );
   *
   * if (error) {
   *   console.error(error.code, error.message, error.cause);
   *   return;
   * }
   * console.log(`${data.length} rows in ${meta.getTotalTimeMs()}ms`);
   * ```
   */
  query = async <TData extends unknown[]>(
    query: SqlTag<TData>,
    options?: BunSqlQueryOptions
  ): AsyncQResult<TData, QueryQError> => {
    const result = this.runQueryWithRetry<TData>(query, options);
    // in a transaction: it waits for the query, even when not awaited
    return await (this.transactionContext?.trackQuery(result) ?? result);
  };

  /**
   * Run a query, see `query()`.
   */
  private readonly runQueryWithRetry = async <TData extends unknown[]>(
    query: SqlTag<TData>,
    options: BunSqlQueryOptions | undefined
  ): AsyncQResult<TData, QueryQError> => {
    const queryOptions = {
      name: options?.name,
      includeColumns:
        options?.includeColumns ??
        this.defaultOptions.query?.includeColumns ??
        true,
    };
    const getSignal = () =>
      createQuerySignal({
        options,
        defaultTimeout: this.defaultOptions.query?.timeout,
        transactionSignal: this.transactionContext?.signal,
      });
    const retry = options?.retry;
    const defaultRetry = this.defaultOptions.query?.retry;
    if (
      this.transactionContext !== undefined ||
      (retry === undefined && defaultRetry === undefined)
    ) {
      return await this.runQuery(query, queryOptions, { getSignal });
    }
    try {
      // one signal for all the attempts: the timeout isn't restarted
      const signal = getSignal();
      return await runQueryWithRetry({
        run: (attempt) =>
          this.runQuery<TData>(query, queryOptions, {
            ...attempt,
            getSignal: () => signal,
          }),
        retry,
        defaultRetry,
        signal,
        log: {
          logger: this.logger,
          source: "bun-sql",
          queryName: options?.name ?? "anonymous",
        },
      });
    } catch (error) {
      // invalid options: reported by the query, it never throws
      return await this.runQuery(query, queryOptions, {
        /** @throws {RangeError} always, the query doesn't run */
        getSignal: () => {
          throw error;
        },
      });
    }
  };

  private readonly runQuery = async <TData extends unknown[]>(
    query: SqlTag<TData>,
    options: { name: string | undefined; includeColumns: boolean },
    context: RunQueryContext
  ): AsyncQResult<TData, QueryQError> => {
    const { getSignal, retries = 0, onFailure } = context;
    const name = options.name ?? "anonymous";
    let signal: AbortSignal | undefined;
    let span: QMetaSqlSpan | undefined;
    let timer: ReturnType<typeof createQueryTimer> | undefined;
    // Bun chooses the connection: the wait for it can't be told
    let isPooled = false;

    try {
      signal = getSignal();
      const compiled = compileQuery(query, this.database);
      // QMeta takes its own frozen copy of the params
      span = createSqlSpan({ sql: compiled.sql, params: compiled.values });
      if (retries > 0) {
        span.retries = retries;
      }
      timer = createQueryTimer(span);

      this.logger.debug(
        'Executing query "{queryName}"',
        this.spanLogger.props(name, span, "query")
      );

      let result: BunSqlResult;
      if (this.transactionContext !== undefined) {
        result = await this.runInTransaction(
          this.transactionContext,
          compiled,
          signal,
          timer.start
        );
      } else if (this.database === "postgres" && signal === undefined) {
        isPooled = true;
        result = await runStatement(this.connection, compiled);
      } else {
        result = await this.runOnLease(compiled, signal, timer.start);
      }
      timer.stop();
      span.affectedRows = result.affectedRows;
      const columnModel = options.includeColumns
        ? this.createColumnModel(result)
        : undefined;

      this.logger.info(
        'Query "{queryName}" executed in {timeMs}ms, affected {affectedRows} row(s)',
        this.spanLogger.props(name, span, "query")
      );
      this.transactionContext?.addSpan(span);

      return createQResultSuccess(
        result.rows as TData,
        new QMeta({
          name,
          spans: span,
          ...(columnModel === undefined ? {} : { columnModel }),
        })
      );
    } catch (error) {
      if (isPooled) {
        timer?.stop();
      } else {
        timer?.fail();
      }
      const message = this.getErrorMessage(error);
      const logFailure = () => {
        this.logger.error('Query "{queryName}" failed: {errorMessage}', {
          ...this.spanLogger.props(name, span, "query"),
          errorMessage: message,
        });
      };
      if (onFailure === undefined) {
        logFailure();
      } else {
        // it can be retried
        onFailure(logFailure);
      }
      if (span !== undefined) {
        this.transactionContext?.addSpan(span);
      }
      this.transactionContext?.onQueryFailed(error);

      return createQueryFailure({
        error,
        message,
        signal,
        meta: new QMeta({
          name,
          ...(span === undefined ? {} : { spans: span }),
        }),
        // in a transaction, the whole transaction must run again
        isConflict:
          signal?.aborted !== true &&
          this.transactionContext === undefined &&
          this.isTransactionConflict(error),
      });
    }
  };

  /**
   * Run a query on a connection of its own, so that an abort only stops this one.
   */
  private readonly runOnLease = async (
    compiled: CompiledSql,
    signal: AbortSignal | undefined,
    onConnection: () => void
  ): Promise<BunSqlResult> => {
    const { client, release } = await acquireConnection(
      this.connection,
      this.database,
      signal
    );
    onConnection();
    const run = async () => {
      try {
        return await runStatement(client, compiled, signal);
      } finally {
        // not before the end of the query, even when it's no longer awaited
        await release();
      }
    };
    return await settleAfterAbort(run(), signal);
  };

  /**
   * Run a query on the connection of the transaction, which waits for it before
   * its end, even when it's no longer awaited after an abort.
   *
   * It waits for the end of an open savepoint: undoing it would undo the query too.
   */
  private readonly runInTransaction = async (
    context: BunSqlTransactionContext,
    compiled: CompiledSql,
    signal: AbortSignal | undefined,
    onConnection: () => void
  ): Promise<BunSqlResult> => {
    context.assertActive();
    const { client, pending, sqlite, turn } = context;
    const { release } = await holdMutex(turn, {
      signal,
      reentrantMessage:
        "The savepoint of this callback is still open, run the queries with the datasource of this callback",
    });
    onConnection();
    let running: Promise<BunSqlResult>;
    if (this.database === "sqlite") {
      running = (async () => {
        try {
          return await runInSqliteTransaction(client, compiled, sqlite);
        } finally {
          release();
        }
      })();
    } else {
      running = runStatement(client, compiled, signal);
      // sent: the database runs the next ones after it
      release();
    }
    pending.add(running);
    void (async () => {
      await Promise.allSettled([running]);
      pending.delete(running);
    })();
    return await settleAfterAbort(running, signal);
  };

  /**
   * Run a query and return the rows and meta, it throws when the query fails.
   *
   * @example
   * ```typescript
   * const { data, meta } = await ds.queryOrThrow(
   *   sql<{ id: number; name: string }>`SELECT id, name FROM product`
   * );
   * ```
   */
  queryOrThrow = async <TData extends unknown[]>(
    query: SqlTag<TData>,
    options?: BunSqlQueryOptions & QueryOrThrowOptions
  ): Promise<{ data: TData; meta: QMeta }> => {
    const result = await this.query<TData>(query, options);
    return {
      data: getDataOrThrow(result, {
        onError: options?.onError ?? this.defaultOptions.queryOrThrow?.onError,
      }),
      meta: result.meta,
    };
  };

  /**
   * Run a query expected to return at most one row, the result `data` is the
   * row or `null`. It never throws, a query returning more than one row is
   * reported as a "TOO_MANY_RESULTS" error.
   *
   * @example
   * ```typescript
   * const { data, error } = await ds.queryOne(
   *   sql<{ id: number; name: string }>`SELECT id, name FROM product WHERE id = ${1}`
   * );
   * ```
   */
  queryOne = async <TData extends unknown[]>(
    query: SqlTag<TData>,
    options?: BunSqlQueryOptions
  ): AsyncQResult<TData[number] | null, QueryOneQError> => {
    const result = await this.query<TData>(query, options);
    if (result.error === undefined) {
      this.spanLogger.logRowCount(result.meta, result.data.length);
    }
    return toOneRowQResult(result);
  };

  /**
   * Run a query expected to return exactly one row and return it, it throws
   * when the query fails, returns no row or more than one row.
   *
   * @example
   * ```typescript
   * const { data } = await ds.queryOneOrThrow(
   *   sql<{ id: number; name: string }>`SELECT id, name FROM product WHERE id = ${1}`
   * );
   * ```
   */
  queryOneOrThrow = async <TData extends unknown[], TDefault = never>(
    query: SqlTag<TData>,
    options?: BunSqlQueryOptions & QueryOneOrThrowOptions<TDefault>
  ): Promise<{ data: TData[number] | TDefault; meta: QMeta }> => {
    const result = await this.queryOne<TData>(query, options);
    return {
      data: getOneRowOrThrow(
        result,
        options,
        this.defaultOptions.queryOneOrThrow
      ),
      meta: result.meta,
    };
  };

  /**
   * Not implemented: `Bun.sql` loads all the rows of a query in memory, it can't
   * read them one at a time yet. Use `query()`, with a `LIMIT` for a large table.
   *
   * @throws {Error} always
   * @see {@link https://github.com/belgattitude/flowblade/issues/1689}
   */
  stream = (
    _query: SqlTag<unknown[]>,
    _options?: QueryStreamOptions
  ): never => {
    throw new Error(
      "stream() is not implemented: Bun.sql can't read the rows one at a time yet, use query()"
    );
  };

  /**
   * Run `fn` in a transaction: committed when it resolves, rolled back when
   * it throws, when `tx.rollback()` is called or when a query of the
   * transaction fails (see `onFailedQuery`). It never throws, errors are
   * reported in the result (`TRANSACTION_FAILED`, `TRANSACTION_CONFLICT`,
   * `ROLLED_BACK`, `ABORTED`...), conflicts can be retried with `retry`.
   *
   * Run the queries with the `tx` datasource of the callback, and await them.
   *
   * SQLite has a single connection: the other queries and transactions wait for
   * the end of this one. It has no isolation level.
   *
   * @example
   * ```typescript
   * const { data, error } = await ds.transaction(
   *   async (tx) => {
   *     await tx.queryOrThrow(sql`UPDATE product SET stock = stock - 1 WHERE id = ${7}`);
   *     const { data: order } = await tx.queryOneOrThrow(
   *       sql<{ id: number }>`INSERT INTO orders (product_id) VALUES (${7}) RETURNING id`
   *     );
   *     return order.id;
   *   },
   *   { isolationLevel: "serializable", retry: true }
   * );
   * ```
   */
  transaction = async <TData>(
    fn: (tx: BunSqlTransactionDatasource) => Promise<TData>,
    options?: TransactionOptions
  ): AsyncQResult<TData, TransactionQError> =>
    await runTransaction<
      {
        lease: BunSqlLease;
        tx: BunSqlTransactionDatasourceImpl;
        sqlite: SqliteTransactionState;
      },
      TData
    >({
      options,
      defaultRetry: this.defaultOptions.transaction?.retry,
      getErrorMessage: this.getErrorMessage,
      isConflictError: this.isTransactionConflict,
      log: { logger: this.logger, source: "bun-sql" },
      /**
       * @throws {Error} when the datasource is already a transaction (nested transactions aren't supported), or doesn't have the isolation level
       */
      begin: async (context) => {
        if (this.transactionContext !== undefined) {
          throw new Error(
            "Nested transactions are not supported, run the queries with the transaction datasource"
          );
        }
        const statement = getBeginStatement(this.database, options ?? {});
        const lease = await context.timeAcquire(() =>
          acquireConnection(this.connection, this.database, options?.signal)
        );
        try {
          await runStatement(lease.client, { sql: statement, values: [] });
        } catch (error) {
          await lease.release();
          throw error;
        }
        const sqlite = { isRolledBack: false };
        // oxlint-disable-next-line no-use-before-define -- subclass, defined after its parent
        const tx = new BunSqlTransactionDatasourceImpl(this.getParams(), {
          ...context,
          signal: options?.signal,
          client: lease.client,
          pending: new Set(),
          turn: new Mutex(),
          sqlite,
        });
        return { lease, tx, sqlite };
      },
      fn: ({ lease, tx }) => lease.run(() => fn(tx)),
      commit: async ({ lease, tx, sqlite }) => {
        await tx.settlePending();
        // an aborted transaction is never committed (the abort reason makes
        // runTransaction() roll back)
        options?.signal?.throwIfAborted();
        assertNotRolledBack(sqlite);
        const { command } = await runStatement(lease.client, {
          sql: "COMMIT",
          values: [],
        });
        if (command === "ROLLBACK") {
          // the answer of Postgres after a failed query, it isn't an error
          throw new Error(
            "The database rolled back the transaction instead of committing it, as one of its queries failed"
          );
        }
        await lease.release();
      },
      rollback: async ({ lease, tx }) => {
        await tx.settlePending();
        try {
          await runStatement(lease.client, { sql: "ROLLBACK", values: [] });
        } finally {
          await lease.release();
        }
      },
    });

  /**
   * Same as `transaction()` but returns the callback result and meta, and
   * throws when the transaction fails.
   *
   * Throws the error thrown by the callback as is, or a
   * `QErrors.TransactionConflict`, `QErrors.TransactionFailed` or
   * `QErrors.Aborted`. To throw your own error, pass an `onError` factory.
   */
  transactionOrThrow = async <TData>(
    fn: (tx: BunSqlTransactionDatasource) => Promise<TData>,
    options?: TransactionOrThrowOptions
  ): Promise<{ data: TData; meta: QMeta }> => {
    const result = await this.transaction(fn, options);
    return {
      data: getDataOrThrow(result, { onError: options?.onError }),
      meta: result.meta,
    };
  };

  /** For the datasource of a transaction, or of a savepoint. */
  protected readonly getParams = (): BunSqlDatasourceParams => {
    return {
      connection: this.connection,
      logger: this.logger,
      logParams: this.logParams,
      isTransactionConflict: this.isTransactionConflict,
      defaultOptions: this.defaultOptions,
    };
  };

  /**
   * The error message to log and report: without anything that could contain
   * a value when `logParams` is false (the driver error stays the `cause` of the
   * result).
   */
  protected readonly getErrorMessage = (error: unknown): string =>
    this.logParams ? getErrorMessage(error) : getSafeBunSqlErrorMessage(error);

  /**
   * The columns of a result. The query has succeeded: it can't fail anymore.
   */
  private readonly createColumnModel = (result: BunSqlResult) => {
    try {
      const { bigint } = this.connection.options as { bigint?: boolean };
      return createBunSqlColumnModel(result, { isBigint: bigint === true });
    } catch (error) {
      this.logger.warn("The column model can't be created: {errorMessage}", {
        errorMessage: this.getErrorMessage(error),
      });
      return undefined;
    }
  };
}

/**
 * Datasource received by the transaction callbacks, see
 * `BunSqlTransactionDatasource`.
 */
class BunSqlTransactionDatasourceImpl
  extends BunSqlDatasource
  implements
    TransactionScopeInterface,
    TransactionSavepointInterface<BunSqlTransactionDatasource>
{
  readonly #context: BunSqlTransactionContext;

  constructor(
    params: BunSqlDatasourceParams,
    context: BunSqlTransactionContext
  ) {
    super(params);
    this.#context = context;
    this.transactionContext = context;
  }

  /**
   * Roll back the transaction by throwing, caught by the transaction runner.
   *
   * @throws {QErrors.RolledBack} always, with the optional `reason`
   */
  rollback = (reason?: string): never => {
    throw new QErrors.RolledBack(reason);
  };

  /**
   * Wait for the queries still running (ie: ignored after an abort).
   *
   * @internal
   */
  settlePending = async (): Promise<void> => {
    await Promise.allSettled(this.#context.pending);
  };

  /**
   * Run `fn` in a savepoint of the transaction: released when it resolves,
   * rolled back to when it throws (the transaction continues).
   *
   * The other queries and savepoints of the transaction wait for its end: undoing it
   * would undo them too. In the callback, use the datasource it receives.
   */
  savepoint = async <TData>(
    fn: (tx: BunSqlTransactionDatasource) => Promise<TData>,
    options?: SavepointOptions
  ): AsyncQResult<TData> => {
    const context = this.#context;
    const name = createSavepointName();
    const run = async (statement: string) => {
      assertNotRolledBack(context.sqlite);
      await runStatement(context.client, {
        sql: `${statement} ${name}`,
        values: [],
      });
    };
    let hold: MutexHold | undefined;
    try {
      return await runSavepoint<
        { tx: BunSqlTransactionDatasourceImpl; hold: MutexHold },
        TData
      >({
        context,
        name,
        options,
        getErrorMessage: this.getErrorMessage,
        begin: async (savepointContext) => {
          hold = await holdMutex(context.turn, {
            signal: context.signal,
            reentrantMessage:
              "The savepoint of this callback is still open, create a nested one with the datasource of this callback",
          });
          // the transaction can have ended meanwhile
          context.assertActive();
          await run("SAVEPOINT");
          const tx = new BunSqlTransactionDatasourceImpl(this.getParams(), {
            ...context,
            ...savepointContext,
            turn: new Mutex(),
          });
          return { tx, hold };
        },
        rollback: async ({ tx }) => {
          await tx.settlePending();
          await run("ROLLBACK TO SAVEPOINT");
        },
        release: async ({ tx }) => {
          await tx.settlePending();
          await run("RELEASE SAVEPOINT");
        },
        fn: ({ tx, hold: { run: runCallback } }) => runCallback(() => fn(tx)),
      });
    } finally {
      hold?.release();
    }
  };

  /**
   * Like `savepoint()`, but return the value returned by the callback or
   * throw: the error thrown by the callback as is, a
   * `QErrors.TransactionFailed` or a `QErrors.TransactionConflict`. To throw
   * your own error, pass an `onError` factory.
   *
   * The savepoint is rolled back before throwing, but the error ends the
   * transaction callback too unless caught.
   */
  savepointOrThrow = async <TData>(
    fn: (tx: BunSqlTransactionDatasource) => Promise<TData>,
    options?: SavepointOrThrowOptions
  ): Promise<{ data: TData; meta: QMeta }> => {
    const result = await this.savepoint(fn, options);
    return {
      data: getDataOrThrow(result, { onError: options?.onError }),
      meta: result.meta,
    };
  };
}

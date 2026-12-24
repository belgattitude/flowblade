import {
  type DuckDBConnection,
  type DuckDBPreparedStatement,
  type DuckDBResult,
  type DuckDBType,
  type DuckDBValue,
  StatementType,
} from "@duckdb/node-api";
import {
  type AsyncQResult,
  type DatasourceInterface,
  QErrors,
  QMeta,
  type DatasourceDefaultOptions,
  type QError,
  type QueryOneOrThrowOptions,
  type QueryOptions,
  type QueryOrThrowOptions,
  type QueryOneQError,
  type QueryQError,
  type QColumnModel,
  type QueryStreamOptions,
  type RetryableQueryOptions,
  type TransactionalDatasourceInterface,
  type TransactionOptions,
  type TransactionQError,
  type TransactionOrThrowOptions,
  type TransactionScopeInterface,
  type DatasourceFeatures,
} from "@flowblade/core";
import {
  assertValidDefaultRetry,
  assertValidDefaultTimeouts,
  combineSignals,
  createQResultSuccess,
  createQueryFailure,
  createQuerySignal,
  createQueryTimer,
  createSpanLogger,
  createSqlSpan,
  createStreamError,
  getDataOrThrow,
  getErrorMessage,
  getOneRowOrThrow,
  type QueryAttempt,
  runQueryWithRetry,
  runTransaction,
  settleAfterAbort,
  type SpanLogger,
  toOneRowQResult,
} from "@flowblade/core/datasource";
import type { SqlTag } from "@flowblade/sql-tag";
import type { Logger } from "@logtape/logtape";

import { createDuckdbColumnModel } from "../column-model/create-duckdb-column-model.ts";
import { deduplicateColumnNames } from "../column-model/deduplicate-column-names.ts";
import { hasOuterJoin } from "../column-model/has-outer-join.ts";
import { maskSql, stripStatementEnd } from "../column-model/mask-sql.ts";
import type {
  DuckdbAcquireOptions,
  DuckdbConnectionLease,
  DuckdbConnectionProvider,
  DuckdbPriority,
} from "../connection/duckdb-connection-provider.ts";
import { DuckdbQueueFullError } from "../connection/duckdb-queue-full-error.ts";
import { DuckdbIdleTimeoutError } from "../connection/duckdb-timeout-errors.ts";
import {
  getConnectionActivity,
  getConnectionLimits,
  MAX_TIMER_MS,
  RELEASE_TIMEOUT_MS,
  setConnectionLimits,
  watchIdle,
} from "../internal/connection-limits.ts";
import {
  type ConnectionHold,
  type ConnectionScope,
  type DuckdbTransactionContext,
  getConnectionLock,
  getContextHold,
  getAbandonedSignal,
  getHeldConnection,
  getHeldProvider,
  getLeaseSignal,
  type ProviderHold,
  type ReleaseLock,
  runWithHold,
  runWithProviderHold,
  getStreamSignal,
  setLeaseSignal,
  startConnectionScope,
  trackConnectionWork,
  type SharedExclusiveLock,
} from "../internal/connection-lock.ts";
import { getResultColumnModel } from "../internal/get-result-columns.ts";
import {
  isDuckdbDuplicateOnCommit,
  isDuckdbTransactionConflict,
} from "../internal/is-duckdb-transaction-conflict.ts";
import {
  readOnConnection,
  runOnConnection,
  trackOpenStream,
} from "../internal/run-on-connection.ts";
import { duckdbDefaultLogtapeLogger } from "../logger/duckdb-default-logtape-logger.ts";

export type DuckdbDatasourceParams = {
  /**
   * A connection shared by all the queries, or a `DuckdbConnectionManager` to
   * run them on several connections.
   */
  connection: DuckDBConnection | DuckdbConnectionProvider;
  /**
   * Priority of the queries, streams and transactions of this datasource when
   * they wait for a connection of the `DuckdbConnectionManager`: the highest is
   * served first. The `priority` option of a call wins. Not used with a single
   * connection.
   *
   * @default "normal"
   */
  priority?: DuckdbPriority;
  /**
   * With a single connection, the maximum time in milliseconds to wait for a
   * transaction, a stream or a `withConnectionLock()` using it: a
   * `DuckdbAcquireTimeoutError` is then the `cause` of the error. It prevents a
   * call from waiting forever, ie: a query run while iterating over a stream,
   * behind a transaction waiting for this stream. The wait goes on when a query
   * is running then. `Infinity` disables it.
   *
   * Like `idleTimeoutMs`, it belongs to the connection: it's shared by all its
   * datasources. With a `DuckdbConnectionManager`, set it on the manager.
   * @default 30_000 (30 seconds)
   */
  acquireTimeoutMs?: number;
  /**
   * With a single connection, the maximum time in milliseconds that a stream, a
   * transaction or a `withConnectionLock()` can keep it without running
   * anything, ie: a stream not read anymore, or a callback that never ends.
   * It's then aborted, with a `DuckdbIdleTimeoutError` as `cause`.
   * `Infinity` disables it.
   *
   * It never stops a running query, however long it takes, and a connection that
   * nothing uses stays available.
   * @default 600_000 (10 minutes)
   */
  idleTimeoutMs?: number;
  /**
   * Optional logtape/logger to use for logging.
   * If not provided, a default logger will be used.
   * @see {@link https://github.com/logtape/logtape}
   */
  logger?: Logger;
  /**
   * Whether to include the query params in the logs, set to `false`
   * when they might contain sensitive data.
   *
   * Params are still available in the result meta (QMeta spans).
   *
   * @default true
   */
  logParams?: boolean;
  /**
   * Default options, keyed by method name, the options passed per query win.
   * `query` is used by `query()` and the methods running it (`queryOrThrow()`,
   * `queryOne()`, `queryOneOrThrow()`); `queryOrThrow` and
   * `queryOneOrThrow` (error factories) only by the named method. `transaction` is used by
   * `transaction()` and `transactionOrThrow()`, the `retry` fields passed per
   * transaction win.
   *
   * @example
   * ```typescript
   * import { HttpInternalServerError, HttpNotFound } from "@httpx/exception";
   *
   * defaultOptions: {
   *   query: {
   *     // Skip the result column model (default: true)
   *     includeColumns: false,
   *   },
   *   // Used by queryOrThrow() only, query() never throws
   *   queryOrThrow: {
   *     onError: ({ error }) => new HttpInternalServerError({ cause: error }),
   *   },
   *   // Used by queryOneOrThrow() only, queryOne() never throws
   *   queryOneOrThrow: {
   *     onError: ({ error }) => new HttpInternalServerError({ cause: error }),
   *     onNoResult: ({ error }) =>
   *       new HttpNotFound({ message: "Resource not found", cause: error }),
   *     onTooManyResults: ({ error, rowCount }) =>
   *       new HttpInternalServerError({
   *         message: `Expected one row, got ${rowCount}`,
   *         cause: error,
   *       }),
   *   },
   *   transaction: {
   *     // Retry the conflicts with another connection, with an exponential
   *     // backoff: 0-500ms, 0-1s, 0-2s then 0-4s
   *     retry: { maxAttempts: 5, baseDelayMs: 500 },
   *   },
   * }
   * ```
   */
  defaultOptions?: DuckdbDatasourceDefaultOptions;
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

type SqlTagInformation = {
  text: string;
  values: unknown[];
};

const compileQuery = (
  query: SqlTag<unknown> | SqlTagInformation
): { sql: string; values: unknown[] } =>
  "compile" in query
    ? query.compile({ dialect: "duckdb" })
    : { sql: query.text, values: query.values };

export type DuckdbPriorityOptions = {
  /**
   * Priority of the call when it waits for a connection of a
   * `DuckdbConnectionManager`: the highest is served first. Not used with a
   * single connection, nor in a transaction or `withConnection()` callback
   * (they already have their connection).
   *
   * Defaults to the `priority` of the datasource.
   */
  priority?: DuckdbPriority;
};

/**
 * Options of `query()` (and of the methods running it), on top of the core
 * ones.
 */
export type DuckdbQueryOptions = QueryOptions & {
  /**
   * Whether the result metadata contains a `QColumnModel`. Disable it on very
   * hot paths with small results, where reading the driver types is measurable
   * (a few microseconds per query).
   *
   * Defaults to the datasource `defaultOptions.query.includeColumns`, then
   * to `true`.
   */
  includeColumns?: boolean;
} & DuckdbPriorityOptions &
  RetryableQueryOptions;

/**
 * Options of `stream()`, on top of the core ones.
 */
export type DuckdbQueryStreamOptions = QueryStreamOptions &
  DuckdbPriorityOptions;

/** Run a statement and read its rows, interrupted when `signal` aborts. */
const readAll = async (
  connection: DuckDBConnection,
  sql: string,
  params: unknown[],
  signal: AbortSignal | undefined
) =>
  await runOnConnection(
    connection,
    signal,
    async () => await connection.runAndReadAll(sql, params as DuckDBValue[])
  );

/**
 * Whether the SQL commits a transaction started by a previous query: running it
 * again isn't enough, the previous queries are rolled back.
 */
const commitsPreviousQueries = (sql: string): boolean => {
  for (const statement of maskSql(sql).split(";")) {
    if (/^\s*(?:begin|start)\b/iu.test(statement)) {
      return false;
    }
    if (/^\s*(?:commit|end)\b/iu.test(statement)) {
      return true;
    }
  }
  return false;
};

/** The errors that failed a transaction started with a `BEGIN` query. */
const failedInTransaction = new WeakSet<Error>();

/**
 * Run the DuckDB call of a query, in `runOnConnection()`. After a conflict, or
 * any error of a query that can be retried, look for a transaction started with
 * a `BEGIN` query before the connection is used by the next query, which isn't
 * waited for.
 *
 * @throws {unknown} the error of `fn`
 */
const withConflictCheck = async <T>(
  connection: DuckDBConnection,
  fn: () => Promise<T>,
  options?: {
    /** Closes the open result, it blocks the connection. */
    closeResult?: () => void;
    /** `shouldRetry` can accept any error. */
    canRetry?: boolean;
  }
): Promise<T> => {
  try {
    return await fn();
  } catch (error) {
    if (
      error instanceof Error &&
      (options?.canRetry === true ||
        isDuckdbTransactionConflict(error) ||
        isDuckdbDuplicateOnCommit(error))
    ) {
      try {
        options?.closeResult?.();
        // DuckDB refuses any query in a failed transaction
        await connection.run("SELECT 1");
      } catch {
        failedInTransaction.add(error);
      }
    }
    throw error;
  }
};

/**
 * The retry of a conflict was refused, the queue of the manager being full: its
 * error still tells why the first attempt failed.
 */
const keepRetriedConflict = (
  error: QError | undefined,
  conflict: QError | undefined
): void => {
  if (conflict !== undefined && error?.cause instanceof DuckdbQueueFullError) {
    error.cause.cause = conflict;
  }
};

/** Run a statement without result (ie: COMMIT), never interrupted. */
const runStatement = async (
  connection: DuckDBConnection,
  sql: string
): Promise<void> => {
  await runOnConnection(connection, undefined, async () => {
    await connection.run(sql);
  });
};

/**
 * Datasource default options of the `DuckdbDatasource`: the core defaults
 * plus the `query()` options.
 */
export type DuckdbDatasourceDefaultOptions = DatasourceDefaultOptions & {
  /**
   * Default options of `query()`, also used by the methods running it
   * (`queryOrThrow()`, `queryOne()` and `queryOneOrThrow()`).
   */
  query?: Pick<DuckdbQueryOptions, "includeColumns" | "retry">;
};

/**
 * Options of the DuckDB `transaction()`: DuckDB has no isolation levels
 * (always snapshot isolation), and a failed query always aborts the
 * transaction (no `onFailedQuery: "commit"`).
 */
export type DuckdbTransactionOptions = Omit<
  TransactionOptions,
  "isolationLevel" | "onFailedQuery"
> &
  DuckdbPriorityOptions;

/**
 * Options of the DuckDB `transactionOrThrow()`.
 */
export type DuckdbTransactionOrThrowOptions = Omit<
  TransactionOrThrowOptions,
  "isolationLevel" | "onFailedQuery"
> &
  DuckdbPriorityOptions;

/**
 * Datasource received by the `transaction()` / `transactionOrThrow()`
 * callbacks: a `DuckdbDatasource` running its queries in the transaction,
 * plus `rollback()`. Nested transactions aren't supported.
 */
export type DuckdbTransactionDatasource = Omit<
  DuckdbDatasource,
  "transaction" | "transactionOrThrow"
> &
  TransactionScopeInterface;

/**
 * What a query runs on, see `DuckdbDatasource.resolveSession()`.
 */
type Session = {
  txContext: DuckdbTransactionContext | undefined;
} & (
  | {
      connection: DuckDBConnection;
      lock: SharedExclusiveLock | undefined;
    }
  | { provider: DuckdbConnectionProvider }
);

/**
 * A connection ready to run a query, to release once done.
 */
type AcquiredConnection = {
  connection: DuckDBConnection;
  release: ReleaseLock | undefined;
  /** Aborted when the manager is closing. */
  closeSignal: AbortSignal | undefined;
};

const isConnectionProvider = (
  connection: DuckDBConnection | DuckdbConnectionProvider
): connection is DuckdbConnectionProvider => "acquire" in connection;

export class DuckdbDatasource
  implements
    DatasourceInterface,
    TransactionalDatasourceInterface<DuckdbTransactionDatasource>
{
  private readonly db: DuckDBConnection | DuckdbConnectionProvider;
  private readonly priority: DuckdbPriority | undefined;
  private readonly logger: Logger;
  private readonly logParams: boolean;
  private readonly spanLogger: SpanLogger;
  private readonly defaultOptions: DuckdbDatasourceDefaultOptions;
  /**
   * Transaction datasource only: reports its queries to `runTransaction()`
   * (spans, failed queries prevent the commit).
   */
  protected transactionContext: DuckdbTransactionContext | undefined;

  /**
   * @throws {RangeError} when a timeout isn't a positive number
   */
  constructor(params: DuckdbDatasourceParams) {
    const { acquireTimeoutMs, idleTimeoutMs } = params;
    assertValidDefaultTimeouts(params.defaultOptions);
    assertValidDefaultRetry(params.defaultOptions);
    this.db = params.connection;
    if (
      (acquireTimeoutMs !== undefined || idleTimeoutMs !== undefined) &&
      !isConnectionProvider(params.connection)
    ) {
      setConnectionLimits(params.connection, {
        acquireTimeoutMs,
        idleTimeoutMs,
      });
    }
    this.priority = params.priority;
    this.logger = params.logger ?? duckdbDefaultLogtapeLogger;
    this.logParams = params.logParams ?? true;
    this.spanLogger = createSpanLogger({
      logger: this.logger,
      source: "duckdb",
      logParams: this.logParams,
    });
    this.defaultOptions = params.defaultOptions ?? {};
  }

  /**
   * What the datasource supports.
   *
   * @example
   * ```typescript
   * ds.features.transactions; // true
   * ```
   */
  get features(): DatasourceFeatures {
    const isInTransaction = this.transactionContext !== undefined;
    return {
      transactions: !isInTransaction,
      savepoints: false,
      isolationLevels: [],
      accessMode: true,
      queryRetry: !isInTransaction,
      queryCancellation: true,
      streaming: true,
      streamCancellation: true,
      columnModel: true,
    };
  }

  /**
   * Return the underlying DuckDB connection.
   *
   * With a `DuckdbConnectionManager`, there is a connection to return in a
   * transaction or `withConnection()` callback only.
   *
   * Warning: using the underlying driver connection isn't recommended
   *          and not covered by api stability. Use at your own risks.
   *
   * @throws {Error} with a `DuckdbConnectionManager`, outside of these callbacks
   */
  getConnection = (): DuckDBConnection => {
    if (!isConnectionProvider(this.db)) {
      return this.db;
    }
    const held = getHeldConnection(this.db);
    if (held === undefined) {
      throw new Error(
        "A datasource using a DuckdbConnectionManager has no connection of its own, get one with ds.withConnection()"
      );
    }
    return held;
  };

  /**
   * Whether the datasource always runs on the same connection. False with a
   * `DuckdbConnectionManager`, also in its `withConnection()` callbacks: the
   * datasource outlives their connection.
   */
  hasOwnConnection = (): boolean => !isConnectionProvider(this.db);

  /**
   * Run a callback with a datasource whose queries all run on the same
   * connection, ie: to use a `TEMP` table or a `SET VARIABLE` in the next
   * query, or to give it to a library that needs `getConnection()`.
   *
   * With a `DuckdbConnectionManager`, the connection is held until the callback
   * ends, then closed with its session state. It waits for the queries not
   * awaited by the callback, and closes the streams left open.
   * With a single connection, the callback simply receives this datasource.
   *
   * The `signal` only stops waiting for the connection: pass it to the queries
   * of the callback too.
   *
   * @throws {unknown} the abort reason when `signal` aborts before the callback starts
   * @throws {unknown} the error of the callback, or the one of getting a connection (ie: a `DuckdbAcquireTimeoutError`)
   *
   * @example
   * ```typescript
   * const top = await ds.withConnection(async (conn) => {
   *   await conn.queryOrThrow(sql`CREATE TEMP TABLE top AS SELECT ...`);
   *   const { data } = await conn.queryOrThrow(sql`SELECT * FROM top`);
   *   return data;
   * });
   * ```
   */
  withConnection = async <T>(
    fn: (ds: DuckdbDatasource) => Promise<T>,
    options?: Pick<QueryOptions, "signal"> &
      DuckdbPriorityOptions &
      Pick<DuckdbAcquireOptions, "isLoading">
  ): Promise<T> => {
    options?.signal?.throwIfAborted();
    if (!isConnectionProvider(this.db)) {
      return await fn(this);
    }
    const held = getHeldConnection(this.db);
    if (held !== undefined) {
      return await fn(new DuckdbDatasource(this.getConnectionParams(held)));
    }
    const lease = await this.acquireLease(this.db, {
      ...this.getAcquireOptions(options, options?.signal),
      ...(options?.isLoading === true ? { isLoading: true } : {}),
    });
    const { connection } = lease;
    const hold: ProviderHold = {
      provider: this.db,
      connection,
      released: false,
    };
    const scope = startConnectionScope(connection);
    let isRunning = false;
    const run = async () => {
      isRunning = true;
      try {
        return await runWithProviderHold(hold, () =>
          fn(new DuckdbDatasource(this.getConnectionParams(connection)))
        );
      } finally {
        isRunning = false;
        // not the one of `refuseLateQueries()`
        if (hold.abandoned === lease.signal) {
          hold.abandoned = undefined;
        }
      }
    };
    try {
      // aborted just after getting the connection
      options?.signal?.throwIfAborted();
      // The callback might never end: don't wait for it once the manager needs
      // the connection back
      return await settleAfterAbort(run(), lease.signal);
    } finally {
      // The queries not awaited still use the connection: like a transaction,
      // wait for them. A stream might never be read, it's closed. Released
      // after: with this datasource, they would wait for another connection.
      await scope.end(new Error("The withConnection() callback has ended"));
      hold.released = true;
      if (isRunning) {
        // its late queries are refused, rather than run on another connection
        hold.abandoned ??= lease.signal;
      }
      await this.giveBack(lease, scope);
    }
  };

  /**
   * Give a connection back at the end of its scope, once nothing uses it. Even
   * when something is stuck: it can't keep the connection.
   */
  private readonly giveBack = async (
    lease: DuckdbConnectionLease,
    scope: ConnectionScope
  ): Promise<void> => {
    let unlock: ReleaseLock | undefined;
    try {
      unlock = await getConnectionLock(lease.connection).acquireExclusive(
        undefined,
        RELEASE_TIMEOUT_MS
      );
    } catch (error) {
      this.logger.warn(
        "A connection was given back while still in use: {errorMessage}",
        { errorMessage: getErrorMessage(error) }
      );
    }
    scope.clear();
    try {
      lease.release();
    } finally {
      unlock?.();
    }
  };

  /**
   * Run a query and return a QResult object.
   *
   * It never throws: when the query fails, `error` holds a QError (message,
   * `code` "QUERY_FAILED" and the DuckDB error as `cause`, or `code`
   * "ABORTED" and the abort reason as `cause`) and `data` is undefined.
   * A conflict with a concurrent write of another connection has the `code`
   * "QUERY_CONFLICT" (the DuckDB error as `cause`): the query can run again. In
   * a transaction, it's the transaction that reports "TRANSACTION_CONFLICT".
   * `meta` is always present (sql, params, timing, affected rows...).
   *
   * The result is a discriminated union: checking `error` narrows `data`,
   * even after destructuring.
   *
   * Rows are converted to JSON compatible values (DuckDB `getRowObjectsJson()`,
   * ie: timestamps as strings).
   * `meta.columnModel` holds an iterable `QColumnModel` with each result
   * column's id, mapped type and raw DuckDB type in `source`, also when there
   * are no rows. Set `includeColumns: false` (per query, or for the datasource
   * with `defaultOptions.query.includeColumns`) to skip the model. When aborted
   * with `signal`, the query is interrupted and the error (`code` "ABORTED")
   * holds the abort reason as `cause`.
   *
   * Use `queryOrThrow()` to get the rows directly and throw on error instead.
   *
   * @example
   * ```typescript
   * import { DuckdbDatasource, sql } from '@flowblade/source-duckdb';
   *
   * const ds = new DuckdbDatasource({ connection: duckdb });
   *
   * const result = await ds.query(
   *   sql<{ productId: number }>`
   *     SELECT range::INTEGER as productId FROM range(1, 100)
   *     WHERE productId BETWEEN ${min}::INTEGER AND ${max}::INTEGER
   *   `,
   *   { name: 'getProducts' }
   * );
   * const { data, error, meta } = result;
   *
   * if (error) {
   *   // error: QError, data: undefined
   *   console.error(error.message, error.cause);
   *   return;
   * }
   * // data is narrowed to { productId: number }[]
   * console.log(`${data.length} rows in ${meta.getTotalTimeMs()}ms`);
   * for (const column of meta.columnModel ?? []) {
   *   console.log(column.id, column.type.kind);
   * }
   *
   * // Optionally: map over the rows (a failing mapper returns an error result)
   * const { data: products } = result.map((row) => {
   *   return { id: row.productId, key: `key-${row.productId}` };
   * });
   *
   * // Send the result to a client, the error cause (driver internals) is left out
   * return Response.json(result.toJsonifiable());
   * ```
   */
  query = async <TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options?: DuckdbQueryOptions
  ): AsyncQResult<TData, QueryQError> => {
    const session = this.resolveSession();
    const result = this.runQueryWithRetry<TData>(rawQuery, options, session);
    if (session.txContext !== undefined) {
      // the transaction waits for the query, even when not awaited
      return await session.txContext.trackQuery(result);
    }
    return await ("connection" in session
      ? trackConnectionWork(session.connection, result)
      : result);
  };

  /**
   * Run a query, see `query()`.
   */
  private readonly runQueryWithRetry = async <TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options: DuckdbQueryOptions | undefined,
    session: Session
  ): AsyncQResult<TData, QueryQError> => {
    const getSignal = () =>
      this.getSignal(
        options,
        session.txContext,
        this.defaultOptions.query?.timeout
      );
    const retry = options?.retry;
    const defaultRetry = this.defaultOptions.query?.retry;
    if (
      session.txContext !== undefined ||
      (retry === undefined && defaultRetry === undefined)
    ) {
      return await this.runQuery(rawQuery, options, session, { getSignal });
    }
    let conflict: QueryQError | undefined;
    try {
      // one signal for all the attempts: the timeout isn't restarted
      const signal = combineSignals(
        getSignal(),
        "connection" in session ? getLeaseSignal(session.connection) : undefined
      );
      const result = await runQueryWithRetry({
        run: (attempt) =>
          this.runQuery(rawQuery, options, session, {
            ...attempt,
            getSignal: () => signal,
          }),
        retry,
        defaultRetry,
        // in a transaction started with `BEGIN`, all of it must run again
        canRetry: ({ cause }) =>
          !(cause instanceof Error && failedInTransaction.has(cause)) &&
          !commitsPreviousQueries(compileQuery(rawQuery).sql),
        signal,
        log: {
          logger: this.logger,
          source: "duckdb",
          queryName: options?.name ?? "anonymous",
        },
        onRetry: ({ error }) => {
          if (error.code === "QUERY_CONFLICT") {
            conflict = error;
          }
        },
      });
      keepRetriedConflict(result.error, conflict);
      return result;
    } catch (error) {
      // invalid options: reported by the query, it never throws
      return await this.runQuery(rawQuery, options, session, {
        /** @throws {RangeError} always, the query doesn't run */
        getSignal: () => {
          throw error;
        },
      });
    }
  };

  private readonly runQuery = async <TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options: DuckdbQueryOptions | undefined,
    session: Session,
    context: RunQueryContext
  ): AsyncQResult<TData, QueryQError> => {
    const { getSignal, retries = 0, onFailure } = context;
    const { txContext } = session;
    const name = options?.name ?? "anonymous";
    let signal: AbortSignal | undefined;
    const { sql, values: params } = compileQuery(rawQuery);
    const span = createSqlSpan({ sql, params });
    if (retries > 0) {
      span.retries = retries;
    }
    const timer = createQueryTimer(span);
    let acquired: AcquiredConnection | undefined;
    try {
      signal = getSignal();
      this.logger.debug(
        'Executing query "{queryName}"',
        this.spanLogger.props(name, span, "query")
      );
      signal?.throwIfAborted();
      txContext?.assertActive();
      // Waits for a running transaction, or a connection
      acquired = await this.acquireConnection(session, {
        signal,
        options,
        logWait: (waitMs, reason) => {
          this.logger.debug(
            `Query "{queryName}" waited {lockWaitMs}ms for a ${reason}`,
            {
              ...this.spanLogger.props(name, span, "query"),
              lockWaitMs: waitMs,
            }
          );
        },
      });
      signal = combineSignals(signal, acquired.closeSignal);
      signal?.throwIfAborted();
      const { connection } = acquired;
      const rows = await runOnConnection(connection, signal, () => {
        // its turn on the connection
        timer.start();
        return withConflictCheck(
          connection,
          async () =>
            await connection.runAndReadAll(sql, params as DuckDBValue[]),
          { canRetry: onFailure !== undefined }
        );
      });
      // Never return the results of an aborted query as complete
      signal?.throwIfAborted();
      span.affectedRows = rows.currentRowCount;
      const columnModel = this.shouldIncludeColumns(options)
        ? getResultColumnModel(rows)
        : undefined;
      timer.stop();

      this.logger.info(
        'Query "{queryName}" executed in {timeMs}ms, affected {affectedRows} row(s)',
        this.spanLogger.props(name, span, "query")
      );
      txContext?.addSpan(span);

      return createQResultSuccess(
        rows.getRowObjectsJson() as TData,
        new QMeta({ name, spans: span, columnModel })
      );
    } catch (error) {
      timer.fail();
      const message = getErrorMessage(error);
      const isConflict =
        signal?.aborted !== true && this.isQueryConflict(error, sql, txContext);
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
      txContext?.addSpan(span);
      txContext?.onQueryFailed(error);

      // The interrupt can make DuckDB fail before the abort check,
      // always report an aborted query with the abort reason as cause
      return createQueryFailure({
        error,
        message,
        signal,
        meta: new QMeta({ name, spans: span }),
        isConflict,
      });
    } finally {
      acquired?.release?.();
    }
  };

  /**
   * Run a query and return the rows directly, or throw when it fails.
   *
   * Throws a `QErrors.QueryFailed` (message prefixed with "Query failed: ",
   * the DuckDB error as `cause`), or a `QErrors.Aborted` when aborted with
   * `signal` (the abort reason as `cause`). To throw your own error, pass
   * an `onError` factory, per query or for the whole datasource with the
   * `defaultOptions.queryOrThrow` param.
   *
   * Use `query()` to handle errors without try/catch.
   *
   * @example
   * ```typescript
   * const ds = new DuckdbDatasource({ connection: duckdb });
   * try {
   *   const { data, meta } = await ds.queryOrThrow(
   *     sql<{ id: number }>`SELECT range::INTEGER as id FROM range(10)`
   *   );
   *   console.log(`${data.length} rows in ${meta.getTotalTimeMs()}ms`);
   * } catch (e) {
   *   // ie: "Query failed: Catalog Error: Table with name product does not exist!"
   *   console.error(e);
   * }
   * ```
   */
  queryOrThrow = async <TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options?: DuckdbQueryOptions & QueryOrThrowOptions
  ): Promise<{
    data: TData;
    meta: QMeta;
  }> => {
    const result = await this.query<TData>(rawQuery, options);
    return {
      data: getDataOrThrow(result, {
        onError: options?.onError ?? this.defaultOptions.queryOrThrow?.onError,
      }),
      meta: result.meta,
    };
  };

  /**
   * Run a query expecting at most one row and return a QResult holding the
   * row, or null when the query returns no row. Like `query()`, it never
   * throws and checking `error` narrows `data`.
   *
   * When the query returns more than one row, the result is an error with
   * `code` "TOO_MANY_RESULTS" and a `QErrors.TooManyResults` as `cause`
   * (query failures: "QUERY_FAILED" or "ABORTED").
   *
   * Check `error` before falling back on `data` (ie: `data ?? fallback`): on
   * error, `data` is undefined and the fallback would hide the failure. For
   * a one-liner, prefer `queryOneOrThrow(query, { defaultValue })`.
   *
   * More than one row is logged as a warning, no row at debug level (often
   * an expected outcome). Also applies to `queryOneOrThrow()`.
   *
   * Note: the SQL is never rewritten and checking the row count is free,
   * but all rows are fetched. When the query isn't constrained by a unique
   * key, bound it to 2 rows (ie: `LIMIT 2`, `TOP 2` on SQL Server).
   *
   * @example
   * ```typescript
   * const ds = new DuckdbDatasource({ connection: duckdb });
   * const query = sql<{ id: number }>`SELECT id FROM product WHERE id = ${id}`;
   *
   * const { data: product, error } = await ds.queryOne(query);
   * if (error) {
   *   // query failure or more than one row
   *   throw new Error(error.message, { cause: error.cause });
   * }
   * if (product === null) {
   *   // not found, ie: return a 404
   * }
   * ```
   */
  queryOne = async <TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options?: DuckdbQueryOptions
  ): AsyncQResult<TData[number] | null, QueryOneQError> => {
    const result = await this.query<TData>(rawQuery, options);
    if (result.error === undefined) {
      this.spanLogger.logRowCount(result.meta, result.data.length);
    }
    return toOneRowQResult(result);
  };

  /**
   * Run a query expecting exactly one row and return it.
   *
   * Throws when the query doesn't return exactly one row:
   * - no row: a `QErrors.NoResult`, unless a `defaultValue` is set (returned
   *   instead),
   * - more than one row: a `QErrors.TooManyResults` (with `rowCount`).
   *
   * Like `queryOrThrow()`, a query failure throws a `QErrors.QueryFailed`
   * (or a `QErrors.Aborted`).
   *
   * The errors can be replaced with `onNoResult` / `onTooManyResults` /
   * `onError` (query failures) factories, per query or for the whole
   * datasource with the `defaultOptions.queryOneOrThrow` param (per query
   * options win).
   * When the row might not exist, set a `defaultValue` or use `queryOne()`.
   *
   * Replaces the deprecated `(await ds.queryOne(query)).getOrThrow()`: to
   * get null when there's no row, set `{ defaultValue: null }`.
   *
   * Note: the SQL is never rewritten and checking the row count is free,
   * but all rows are fetched. When the query isn't constrained by a unique
   * key, bound it to 2 rows (ie: `LIMIT 2`, `TOP 2` on SQL Server).
   *
   * @example
   * ```typescript
   * import { HttpNotFound } from "@httpx/exception";
   *
   * const ds = new DuckdbDatasource({ connection: duckdb });
   * const query = sql<{ id: number }>`SELECT id FROM product WHERE id = ${id}`;
   *
   * // Throws when there isn't exactly one row
   * const { data: row, meta } = await ds.queryOneOrThrow(query);
   *
   * // Or throw your own error (for the whole datasource: `defaultOptions.queryOneOrThrow`)
   * const { data: product } = await ds.queryOneOrThrow(query, {
   *   onNoResult: ({ error }) =>
   *     new HttpNotFound({ message: `Product ${id} not found`, cause: error }),
   * });
   *
   * // Or return a default value when there's no row
   * const { data: settings } = await ds.queryOneOrThrow(settingsQuery, {
   *   defaultValue: defaultSettings,
   * });
   * ```
   */
  queryOneOrThrow = async <TData extends unknown[], TDefault = never>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options?: DuckdbQueryOptions & QueryOneOrThrowOptions<TDefault>
  ): Promise<{
    data: TData[number] | TDefault;
    meta: QMeta;
  }> => {
    const result = await this.queryOne<TData>(rawQuery, options);
    const data = getOneRowOrThrow(
      result,
      options,
      this.defaultOptions.queryOneOrThrow
    );
    return {
      data,
      meta:
        result.data === null
          ? result.meta.withColumnModel(undefined)
          : result.meta,
    };
  };

  /**
   * Stream the rows of a query, one row at a time, rather than loading
   * the whole result in memory.
   *
   * Rows are read chunk by chunk from DuckDB and converted like `query()`
   * results (JSON compatible values). Breaking or returning before the stream
   * has ended is supported and releases the underlying resources.
   *
   * Unlike `query()`, errors are thrown while iterating: a `QErrors.QueryFailed`,
   * or a `QErrors.Aborted` when aborted with `signal`.
   *
   * Note: the `chunkSize` option is ignored, DuckDB uses its own chunk size.
   *
   * @example
   * ```typescript
   * const ds = new DuckdbDatasource({ connection: duckdb });
   *
   * const stream = ds.stream(
   *   sql<{ id: number }>`SELECT range::INTEGER as id FROM range(10)`
   * );
   * for await (const row of stream) {
   *   console.log(row.id);
   *   if (row.id === 5) {
   *     break;
   *   }
   * }
   * ```
   *
   * @yields Each row of the query result as it is streamed.
   * @throws QErrors.QueryFailed with the DuckDB error as cause when the query fails, QErrors.Aborted with the abort reason as cause when aborted.
   */
  async *stream<TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options?: DuckdbQueryStreamOptions
  ): AsyncIterableIterator<TData[number]> {
    const name = options?.name ?? "anonymous";
    // resolved once: the transaction the query runs in, and its connection
    const session = this.resolveSession();
    const { txContext } = session;
    let signal = this.getSignal(
      options,
      txContext,
      this.defaultOptions.stream?.timeout
    );
    const { sql, values: params } = compileQuery(rawQuery);
    const span = createSqlSpan({ sql, params });
    const timer = createQueryTimer(span);
    let acquired: AcquiredConnection | undefined;

    this.logger.debug(
      'Streaming query "{queryName}"',
      this.spanLogger.props(name, span, "stream")
    );

    let rowCount = 0;
    let failed = false;
    let result: DuckDBResult | undefined;
    let untrackStream: (() => void) | undefined;
    let isPaused = false;
    let idleTimer: NodeJS.Timeout | undefined;
    // Since DuckDB 2.0, a stream not read to the end (break / return / failure)
    // blocks the connection until closed. Both can be called twice.
    const releaseResult = () => {
      try {
        result?.closeSync();
      } finally {
        result = undefined;
        untrackStream?.();
        acquired?.release?.();
      }
    };
    // The consumer might never read again: don't wait for it. The next read
    // throws.
    const onAbort = () => {
      clearInterval(idleTimer);
      if (isPaused) {
        try {
          releaseResult();
        } catch (error) {
          this.logger.warn("Could not close a stream: {errorMessage}", {
            errorMessage: getErrorMessage(error),
          });
        }
      }
    };

    try {
      signal?.throwIfAborted();
      txContext?.assertActive();
      // Held until the stream ends: a transaction waits for it
      acquired = await this.acquireConnection(session, {
        signal,
        options,
        logWait: (waitMs, reason) => {
          this.logger.debug(
            `Streaming query "{queryName}" waited {lockWaitMs}ms for a ${reason}`,
            {
              ...this.spanLogger.props(name, span, "stream"),
              lockWaitMs: waitMs,
            }
          );
        },
      });
      signal = combineSignals(
        combineSignals(signal, acquired.closeSignal),
        getStreamSignal(acquired.connection)
      );
      const { idleTimeoutMs } = getConnectionLimits(acquired.connection);
      if (idleTimeoutMs !== Infinity) {
        // The consumer might never read again, nor close the stream
        const idle = new AbortController();
        signal = combineSignals(signal, idle.signal);
        let lastRowCount = -1;
        idleTimer = setInterval(
          () => {
            if (isPaused && rowCount === lastRowCount) {
              idle.abort(
                new DuckdbIdleTimeoutError(
                  `The stream was left unread for more than ${idleTimeoutMs}ms`
                )
              );
            }
            lastRowCount = rowCount;
          },
          Math.min(idleTimeoutMs, MAX_TIMER_MS)
        );
        idleTimer.unref();
      }
      signal?.throwIfAborted();
      signal?.addEventListener("abort", onAbort, { once: true });
      const { connection } = acquired;
      // reading the rows already fetched is using the connection too
      const activity = getConnectionActivity(connection);
      const holderActivity = getContextHold(
        getConnectionLock(connection)
      )?.activity;
      result = await runOnConnection(connection, signal, () => {
        timer.start();
        return withConflictCheck(
          connection,
          async () => await connection.stream(sql, params as DuckDBValue[])
        );
      });
      untrackStream = trackOpenStream(connection, result);
      const chunks = result.yieldRowObjectJson();
      const fetchChunk = () =>
        withConflictCheck(connection, async () => await chunks.next(), {
          closeResult: () => {
            result?.closeSync();
          },
        });
      const fetchNext = async () =>
        await readOnConnection(connection, signal, result, fetchChunk);
      let chunk = await fetchNext();
      while (chunk.done !== true) {
        for (const row of chunk.value) {
          // The rows already fetched aren't delivered after an abort
          signal?.throwIfAborted();
          rowCount++;
          activity.markUsed();
          holderActivity?.markUsed();
          isPaused = true;
          yield row as TData[number];
          isPaused = false;
        }
        // oxlint-disable-next-line no-await-in-loop -- read in order
        chunk = await fetchNext();
      }
      // An interrupted stream can end without error, never report it as complete
      signal?.throwIfAborted();
    } catch (error) {
      failed = true;
      timer.fail();
      span.affectedRows = rowCount;
      const message = getErrorMessage(error);

      this.logger.error(
        'Streaming query "{queryName}" failed: {errorMessage}',
        {
          ...this.spanLogger.props(name, span, "stream"),
          errorMessage: message,
        }
      );
      txContext?.onQueryFailed(error);

      // The interrupt can hit the next chunk fetch before the between-chunks check,
      // always report an aborted stream with the abort reason as cause
      throw createStreamError(
        error,
        message,
        signal,
        signal?.aborted !== true && this.isQueryConflict(error, sql, txContext)
      );
    } finally {
      clearInterval(idleTimer);
      signal?.removeEventListener("abort", onAbort);
      releaseResult();
      // Runs on completion, on early exit (break / return) and on failure,
      // the failure being already logged as an error above.
      if (!failed) {
        timer.stop();
        span.affectedRows = rowCount;

        this.logger.info(
          'Streaming query "{queryName}" executed in {timeMs}ms, streamed {affectedRows} row(s)',
          this.spanLogger.props(name, span, "stream")
        );
      }
      txContext?.addSpan(span);
    }
  }

  /**
   * Describe the columns of a query as a `QColumnModel`, with the name, type
   * and (when available) nullability of each column, without reading rows. The
   * query is prepared; `SELECT` statements are also described with `DESCRIBE`.
   * Use it ie: to build the headers of a data grid before (or without) loading
   * the rows.
   *
   * The model holds the structural information (`type`, `nullable`,
   * `source`), add what is specific to your presentation with
   * `QColumnModel.with()`.
   *
   * For `SELECT`, `nullable` is inferred with one extra `DESCRIBE` statement;
   * bound parameter values are passed to it. `true` is reported when DuckDB
   * says a column may be null. A `NOT NULL` result is left unknown
   * (`undefined`), not reported as `false`, because a view can hide an outer
   * join. When `DESCRIBE` succeeds, a SQL-text heuristic marks every column
   * nullable when it detects an outer join in the query. Nullability is also
   * unset when `DESCRIBE` is skipped, unavailable, or returns a different
   * number of columns, and for a statement that isn't a `SELECT` (ie:
   * `INSERT ... RETURNING`).
   *
   * Like `stream()`, it throws a `QErrors.QueryFailed` (the DuckDB error as
   * cause, ie: a syntax error or an unknown table). An aborted `signal` throws
   * `QErrors.Aborted` when checked before work or while waiting for the
   * connection lock; it doesn't interrupt an in-progress DuckDB prepare or
   * `DESCRIBE`, which may still complete. It waits for a running transaction
   * like the queries do.
   *
   * @example
   * ```typescript
   * const ds = new DuckdbDatasource({ connection: duckdb });
   *
   * const model = await ds.getColumnModel(
   *   sql<{ id: number; name: string }>`SELECT id, name FROM product WHERE id = ${42}`
   * );
   * model.getColumn("name")?.type; // { kind: "string" }
   * // Nullable can be true or unknown; a NOT NULL result is never asserted false.
   * model.getColumn("id")?.nullable;
   *
   * const displayModel = model.with({
   *   name: { display: { label: "Product name" } },
   * });
   * const gridColumns = displayModel.columns.map((column) => ({
   *   field: column.id,
   *   headerName: column.display?.label ?? column.id,
   *   hide: column.display?.hidden,
   *   width: column.display?.width,
   * }));
   *
   * // Skip the extra DESCRIBE statement when nullability is not needed.
   * const namesOnly = await ds.getColumnModel(
   *   sql`SELECT id, name FROM product`,
   *   { includeNullable: false },
   * );
   * ```
   *
   * @throws {QErrors.QueryFailed} when the query can't be prepared
   * @throws {QErrors.Aborted} when aborted with `signal`
   */
  getColumnModel = async <TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options?: Pick<QueryOptions, "signal"> &
      DuckdbPriorityOptions & {
        /**
         * Whether to report which columns can be null, with one more
         * statement (`DESCRIBE`). A query with a bound parameter used as a
         * column needs that statement for the names anyway, it is run once.
         *
         * @default true
         */
        includeNullable?: boolean;
      }
  ): Promise<QColumnModel> => {
    const session = this.resolveSession();
    const described = this.describeColumnModel(rawQuery, options, session);
    // in a transaction: it waits for the description, even when not awaited,
    // and a failure is not committed
    return await (session.txContext?.trackQuery(described) ?? described);
  };

  /**
   * The timeout of `stream()` set in the `defaultOptions`, for the code
   * running a stream to know when it ends.
   */
  readonly getDefaultStreamTimeout = (): number | undefined =>
    this.defaultOptions.stream?.timeout;

  /**
   * The `idleTimeoutMs` of its connection, or of its `DuckdbConnectionManager`:
   * a library keeping the connection can't wait longer for its user. Undefined
   * when it isn't known, with a custom connection provider.
   */
  readonly getIdleTimeoutMs = (): number | undefined =>
    isConnectionProvider(this.db)
      ? this.db.idleTimeoutMs
      : getConnectionLimits(this.db).idleTimeoutMs;

  private readonly describeColumnModel = async <TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options:
      | (Pick<QueryOptions, "signal"> &
          DuckdbPriorityOptions & { includeNullable?: boolean })
      | undefined,
    session: Session
  ): Promise<QColumnModel> => {
    const { txContext } = session;
    const { sql, values: params } = compileQuery(rawQuery);
    let signal = this.getSignal(options, txContext);
    let acquired: AcquiredConnection | undefined;
    try {
      signal?.throwIfAborted();
      txContext?.assertActive();
      acquired = await this.acquireConnection(session, { signal, options });
      signal = combineSignals(signal, acquired.closeSignal);
      signal?.throwIfAborted();
      const { connection } = acquired;
      const prepared = await runOnConnection(
        connection,
        signal,
        async () => await connection.prepare(sql)
      );
      try {
        const { names, types, described } = await this.readColumns(
          connection,
          prepared,
          sql,
          params,
          signal
        );
        signal?.throwIfAborted();
        const nullable =
          options?.includeNullable !== false &&
          prepared.statementType === StatementType.SELECT
            ? await this.describeNullable(
                connection,
                sql,
                params,
                types.length,
                signal,
                described
              )
            : undefined;
        // Never return the model of an aborted call
        signal?.throwIfAborted();
        return createDuckdbColumnModel({
          names: deduplicateColumnNames(names),
          types,
          nullable,
        });
      } finally {
        prepared.destroySync();
      }
    } catch (error) {
      txContext?.onQueryFailed(error);
      throw createStreamError(error, getErrorMessage(error), signal);
    } finally {
      acquired?.release?.();
    }
  };

  /**
   * The names and types of the columns of a prepared statement. DuckDB can't
   * resolve the type of a bound parameter used as a column (ie:
   * `SELECT ${42} AS id`) before it is bound, reading it throws: a `SELECT`
   * is then resolved with the values bound, without reading a row
   * (`LIMIT 0`), and the names come from `DESCRIBE` (the prepared statement
   * doesn't report them, and DuckDB renames the duplicates of a subquery, ie:
   * "a_1" while the rows have "a:1"). The `DESCRIBE` rows are returned, to be
   * reused for the nullability.
   */
  private readonly readColumns = async (
    connection: DuckDBConnection,
    prepared: DuckDBPreparedStatement,
    sql: string,
    params: unknown[],
    signal: AbortSignal | undefined
  ): Promise<{
    names: string[];
    types: DuckDBType[];
    described?: Record<string, unknown>[];
  }> => {
    try {
      const names: string[] = [];
      const types: DuckDBType[] = [];
      for (let index = 0; index < prepared.columnCount; index++) {
        names.push(prepared.columnName(index));
        types.push(prepared.columnType(index));
      }
      return { names, types };
    } catch (error) {
      if (prepared.statementType !== StatementType.SELECT) {
        throw error;
      }
    }
    // A newline before the closing parenthesis: the query may end with a line
    // comment. A terminator (and what follows it) can't be in a subquery.
    const inner = stripStatementEnd(sql);
    const result = await readAll(
      connection,
      `SELECT * FROM (${inner}\n) LIMIT 0`,
      params,
      signal
    );
    const types = result.columnTypes();
    const describedResult = await readAll(
      connection,
      `DESCRIBE ${sql}`,
      params,
      signal
    );
    const described = describedResult.getRowObjectsJson();
    if (described.length !== types.length) {
      throw new Error(
        `Expected ${types.length} column names, received ${described.length}`
      );
    }
    const names = described.map((row) =>
      typeof row.column_name === "string" ? row.column_name : ""
    );
    return { names, types, described };
  };

  /**
   * Whether each column of a query can be null, from `DESCRIBE`: undefined
   * when it can't be described (ie: not a SELECT, a DESCRIBE failure, or a
   * different number of columns). Positive nullability is retained, but a
   * `NOT NULL` result is left unknown because a view can hide an outer join
   * that changes nullability. The rows of a `DESCRIBE` already run can be
   * given.
   */
  private readonly describeNullable = async (
    connection: DuckDBConnection,
    sql: string,
    params: unknown[],
    columnCount: number,
    signal: AbortSignal | undefined,
    described?: Record<string, unknown>[]
  ): Promise<(boolean | undefined)[] | undefined> => {
    let rows = described;
    if (rows === undefined) {
      try {
        const result = await readAll(
          connection,
          `DESCRIBE ${sql}`,
          params,
          signal
        );
        rows = result.getRowObjectsJson();
      } catch {
        return undefined;
      }
    }
    if (rows.length !== columnCount) {
      return undefined;
    }
    const outerJoin = hasOuterJoin(sql);
    return rows.map((row) => {
      if (outerJoin || row.null !== "NO") {
        return true;
      }
      return undefined;
    });
  };

  /**
   * Run a callback in a transaction and return a QResult holding the value
   * returned by the callback.
   *
   * The callback receives a datasource running its queries in the transaction
   * (`query()`, `queryOrThrow()`, `queryOne()`, `queryOneOrThrow()` and
   * `stream()`). The transaction is committed when the callback returns, and
   * rolled back when it throws or calls `tx.rollback()`.
   *
   * It never throws, `error.code` is:
   * - "ROLLED_BACK": the callback threw (ie: a failed `tx.queryOrThrow()`) or
   *   called `tx.rollback()`, the thrown error is the `cause`,
   * - "TRANSACTION_FAILED": a query failed in the transaction (handled by
   *   the callback or not, it's then rolled back), or the transaction
   *   couldn't begin, commit or roll back, the driver error is the `cause`,
   * - "TRANSACTION_CONFLICT": the transaction conflicts with a concurrent one
   *   (of another connection), it can be retried (see `retry`),
   * - "ABORTED": aborted with `signal`, the abort reason is the `cause`.
   *
   * `meta` holds a "transaction" span followed by the spans of the queries
   * run in the transaction.
   *
   * The transaction holds the connection: the queries and streams of the
   * datasources using the same connection (and `withConnectionLock()`
   * callbacks) wait for it to end, and it waits for the running ones to end
   * before beginning. In the callback (its async context), they run in the
   * transaction rather than waiting forever: prefer `tx` though.
   *
   * Notes:
   * - A failed query is never committed, even when handled by the callback
   *   (ie: `tx.query()` never throws): DuckDB aborts the transaction on any
   *   error and silently rolls back on commit. Prefer the throwing methods
   *   (ie: `tx.queryOrThrow()`) in the callback.
   * - Don't start a transaction while iterating over a stream of the same
   *   connection, it would wait for the stream forever.
   * - Await the queries: a query not awaited still ends before the commit
   *   (the transaction waits for it), but a query started after the callback
   *   returned fails. Fully consume (or break) the `tx.stream()` iterators.
   * - DuckDB has no isolation levels (snapshot isolation) and doesn't support
   *   nested transactions.
   *
   * @example
   * ```typescript
   * import { DuckdbDatasource, sql } from '@flowblade/source-duckdb';
   *
   * const ds = new DuckdbDatasource({ connection: duckdb });
   *
   * const { data: count, error, meta } = await ds.transaction(
   *   async (tx) => {
   *     await tx.queryOrThrow(sql`DELETE FROM product WHERE expired`);
   *     await tx.queryOrThrow(sql`INSERT INTO product SELECT * FROM staging`);
   *     const { data: row } = await tx.queryOneOrThrow(
   *       sql<{ count: number }>`SELECT count(*)::INTEGER as count FROM product`
   *     );
   *     if (row.count === 0) {
   *       // Rolls back, error.code: "ROLLED_BACK"
   *       tx.rollback('empty product table');
   *     }
   *     return row.count;
   *   },
   *   { name: 'refreshProducts' }
   * );
   *
   * if (error) {
   *   // "ROLLED_BACK", "TRANSACTION_FAILED", "TRANSACTION_CONFLICT" or "ABORTED"
   *   console.error(error.code, error.message, error.cause);
   * }
   * ```
   */
  transaction = async <TData>(
    fn: (tx: DuckdbTransactionDatasource) => Promise<TData>,
    options?: DuckdbTransactionOptions
  ): AsyncQResult<TData, TransactionQError> => {
    const connection = isConnectionProvider(this.db)
      ? getHeldConnection(this.db)
      : this.db;
    const result = this.runTransaction(fn, options, connection);
    return await (connection === undefined
      ? result
      : trackConnectionWork(connection, result));
  };

  private readonly runTransaction = async <TData>(
    fn: (tx: DuckdbTransactionDatasource) => Promise<TData>,
    options: DuckdbTransactionOptions | undefined,
    connectionInUse: DuckDBConnection | undefined
  ): AsyncQResult<TData, TransactionQError> => {
    const accessMode = options?.accessMode;
    // Undefined with a single connection, or when its connection isn't known
    // yet: `closing` is then aborted with its lease, or when left idle
    const inUseSignal =
      connectionInUse === undefined
        ? undefined
        : getLeaseSignal(connectionInUse);
    const closing = new AbortController();
    const signal = combineSignals(
      options?.signal,
      inUseSignal ?? closing.signal
    );

    let conflict: QError | undefined;
    const result = await runTransaction<
      {
        tx: DuckdbTransactionDatasourceImpl;
        connection: DuckDBConnection;
        run: (fn: () => Promise<TData>) => Promise<TData>;
        release: () => Promise<void>;
      },
      TData
    >({
      // DuckDB aborts the transaction on any failed query: a commit would
      // silently roll back
      options: {
        ...options,
        onFailedQuery: "rollback",
        ...(signal === undefined ? {} : { signal }),
      },
      defaultRetry: this.defaultOptions.transaction?.retry,
      onRetry: ({ error }) => {
        conflict = error;
      },
      isConflictError: isDuckdbTransactionConflict,
      log: { logger: this.logger, source: "duckdb" },
      /**
       * @throws {Error} when already in a transaction (nested transactions aren't supported)
       * @throws {Error} when the connection is held by this async context (ie: in a `withConnectionLock()` callback)
       * @throws {Error} when an `isolationLevel` is set, DuckDB doesn't support it
       * @throws {unknown} the error of the `BEGIN TRANSACTION` statement (the lock is released), or the abort reason when `signal` aborts while waiting for the lock
       */
      begin: async (context) => {
        const nestedMessage =
          "Nested transactions are not supported, run the queries with the transaction datasource";
        if (this.transactionContext !== undefined) {
          throw new Error(nestedMessage);
        }
        // not in the types, but might be passed through TransactionalDatasourceInterface
        if (
          options !== undefined &&
          "isolationLevel" in options &&
          options.isolationLevel !== undefined
        ) {
          throw new Error(
            "DuckDB doesn't support isolation levels (snapshot isolation)"
          );
        }
        const provider = isConnectionProvider(this.db) ? this.db : undefined;
        const lease =
          provider === undefined || getHeldConnection(provider) !== undefined
            ? undefined
            : await context.timeAcquire(() =>
                this.acquireLease(
                  provider,
                  this.getAcquireOptions(options, signal)
                )
              );
        const leaseSignal = lease?.signal;
        const onLeaseAbort = () => {
          closing.abort(leaseSignal?.reason);
        };
        leaseSignal?.addEventListener("abort", onLeaseAbort, { once: true });
        if (leaseSignal?.aborted === true) {
          // before the listener: closed just after giving the connection
          onLeaseAbort();
        }
        try {
          const connection = lease?.connection ?? this.getConnection();
          const lock = getConnectionLock(connection);
          const contextHold = getContextHold(lock);
          if (contextHold?.transaction !== undefined) {
            throw new Error(nestedMessage);
          }
          if (contextHold !== undefined) {
            // would wait for the lock held by this async context forever
            throw new Error(
              "Can't begin a transaction while the connection is held by this async context (ie: in a withConnectionLock() callback)"
            );
          }
          const releaseLock = await context.timeAcquire(() =>
            lock.acquireExclusive(signal)
          );
          const scope =
            lease === undefined ? undefined : startConnectionScope(connection);
          try {
            await runStatement(
              connection,
              accessMode === "read only"
                ? "BEGIN TRANSACTION READ ONLY"
                : "BEGIN TRANSACTION"
            );
          } catch (error) {
            scope?.clear();
            releaseLock();
            throw error;
          }
          const stopWatching =
            (inUseSignal ?? leaseSignal) === undefined
              ? watchIdle({
                  activity: getConnectionActivity(connection),
                  idleTimeoutMs: getConnectionLimits(connection).idleTimeoutMs,
                  onIdle: (error) => {
                    closing.abort(error);
                  },
                })
              : undefined;
          // oxlint-disable-next-line no-use-before-define -- subclass, defined after its parent
          const tx = new DuckdbTransactionDatasourceImpl(
            this.getConnectionParams(connection),
            { ...context, signal }
          );
          // The callback holds the connection: in its async context, the
          // queries of the datasources on this connection (or on its manager)
          // run in the transaction
          const hold: ConnectionHold = {
            lock,
            released: false,
            transaction: { ...context, signal },
          };
          // with the datasource of a `withConnection()` callback, the one it's
          // called on has the provider
          const holdProvider = provider ?? getHeldProvider(connection);
          const providerHold: ProviderHold | undefined =
            holdProvider === undefined
              ? undefined
              : { provider: holdProvider, connection, released: false };
          const setRunning = (isRunning: boolean) => {
            hold.running = isRunning;
            if (providerHold !== undefined) {
              providerHold.running = isRunning;
            }
          };
          return {
            tx,
            connection,
            run: async (runFn) => {
              // An aborted callback can go on after the rollback: its queries
              // are refused, rather than run out of the transaction
              setRunning(true);
              try {
                return await runWithHold(hold, () =>
                  providerHold === undefined
                    ? runFn()
                    : runWithProviderHold(providerHold, runFn)
                );
              } finally {
                setRunning(false);
              }
            },
            release: async () => {
              stopWatching?.();
              hold.released = true;
              if (providerHold !== undefined) {
                providerHold.released = true;
              }
              releaseLock();
              if (lease !== undefined && scope !== undefined) {
                // ie: a `CrossQuery` built in the callback closes
                await scope.end(new Error("The transaction has ended"));
                await this.giveBack(lease, scope);
              }
            },
          };
        } catch (error) {
          lease?.release();
          throw error;
        }
      },
      fn: ({ tx, run }) => run(() => fn(tx)),
      commit: async ({ connection, release }) => {
        // On failure, runTransaction() rolls back and releases the connection
        await runStatement(connection, "COMMIT");
        await release();
      },
      rollback: async ({ connection, release }) => {
        try {
          await runStatement(connection, "ROLLBACK");
        } catch (error) {
          // The manager is closed: closing the connection rolls back
          if (getLeaseSignal(connection)?.aborted !== true) {
            throw error;
          }
        } finally {
          await release();
        }
      },
    });

    keepRetriedConflict(result.error, conflict);
    return result;
  };

  /**
   * Run a callback in a transaction and return the value returned by the
   * callback, or throw when the transaction is rolled back or fails.
   *
   * Like `transaction()`, the callback receives a datasource running its
   * queries in the transaction, committed when the callback returns and
   * rolled back when it throws or calls `tx.rollback()`.
   *
   * Throws the error thrown by the callback as is (ie: a `QErrors.QueryFailed`
   * from `tx.queryOrThrow()`, a `QErrors.RolledBack` from `tx.rollback()`),
   * a `QErrors.TransactionConflict` when it conflicts with a concurrent one,
   * a `QErrors.TransactionFailed` when a query failed in the transaction
   * (handled by the callback) or the transaction couldn't begin, commit
   * or roll back, or a `QErrors.Aborted` when aborted with `signal`. To throw
   * your own error, pass an `onError` factory.
   *
   * @example
   * ```typescript
   * import { DuckdbDatasource, sql } from '@flowblade/source-duckdb';
   *
   * const ds = new DuckdbDatasource({ connection: duckdb });
   *
   * await ds.transactionOrThrow(
   *   async (tx) => {
   *     await tx.queryOrThrow(sql`DELETE FROM product WHERE expired`);
   *     await tx.queryOrThrow(sql`INSERT INTO product SELECT * FROM staging`);
   *   },
   *   { name: 'refreshProducts' }
   * );
   * ```
   */
  transactionOrThrow = async <TData>(
    fn: (tx: DuckdbTransactionDatasource) => Promise<TData>,
    options?: DuckdbTransactionOrThrowOptions
  ): Promise<{ data: TData; meta: QMeta }> => {
    const result = await this.transaction(fn, options);
    return {
      data: getDataOrThrow(result, { onError: options?.onError }),
      meta: result.meta,
    };
  };

  /**
   * Whether to report the columns: the query option, then the datasource
   * default, then true.
   */
  private readonly shouldIncludeColumns = (
    options: Pick<DuckdbQueryOptions, "includeColumns"> | undefined
  ): boolean =>
    options?.includeColumns ??
    this.defaultOptions.query?.includeColumns ??
    true;

  /**
   * Combine the query signal and timeout with the transaction signal, if any.
   * @throws {RangeError} when the timeout is invalid
   */
  private readonly getSignal = (
    options: Pick<QueryOptions, "signal" | "timeout"> | undefined,
    txContext: DuckdbTransactionContext | undefined,
    defaultTimeout?: number
  ): AbortSignal | undefined =>
    createQuerySignal({
      options,
      defaultTimeout,
      transactionSignal:
        txContext?.signal ??
        (isConnectionProvider(this.db)
          ? getAbandonedSignal(this.db)
          : undefined),
    });

  /**
   * Whether running the query again is enough: in a transaction, the whole
   * transaction must run again ("TRANSACTION_CONFLICT"), also when it was
   * started with a `BEGIN` query.
   */
  private readonly isQueryConflict = (
    error: unknown,
    sql: string,
    txContext: DuckdbTransactionContext | undefined
  ): boolean =>
    txContext === undefined &&
    (isDuckdbTransactionConflict(error) || isDuckdbDuplicateOnCommit(error)) &&
    !failedInTransaction.has(error as Error) &&
    !commitsPreviousQueries(sql);

  /**
   * Params of a datasource running on one connection of the manager.
   */
  private readonly getConnectionParams = (
    connection: DuckDBConnection
  ): DuckdbDatasourceParams => {
    return {
      connection,
      logger: this.logger,
      logParams: this.logParams,
      defaultOptions: this.defaultOptions,
    };
  };

  /**
   * Get a connection for several queries: they are aborted with its signal.
   */
  private readonly acquireLease = async (
    provider: DuckdbConnectionProvider,
    options: DuckdbAcquireOptions
  ): Promise<DuckdbConnectionLease> => {
    getAbandonedSignal(provider)?.throwIfAborted();
    const lease = await provider.acquire(options);
    const { connection } = lease;
    // What ran on the connection has succeeded, or has its own error
    const release = () => {
      try {
        lease.release();
      } catch (error) {
        this.logger.warn("Could not release a connection: {errorMessage}", {
          errorMessage: getErrorMessage(error),
        });
      }
    };
    if (lease.signal !== undefined) {
      setLeaseSignal(connection, lease.signal);
      return { connection, signal: lease.signal, release };
    }
    // A custom provider that never asks for its connection
    const idle = new AbortController();
    const stopWatching = watchIdle({
      activity: getConnectionActivity(connection),
      idleTimeoutMs: getConnectionLimits(connection).idleTimeoutMs,
      onIdle: (error) => {
        idle.abort(error);
      },
    });
    setLeaseSignal(connection, idle.signal);
    return {
      connection,
      signal: idle.signal,
      release: () => {
        stopWatching();
        setLeaseSignal(connection, undefined);
        release();
      },
    };
  };

  private readonly getAcquireOptions = (
    options: DuckdbPriorityOptions | undefined,
    signal: AbortSignal | undefined
  ): DuckdbAcquireOptions => {
    return { priority: options?.priority ?? this.priority, signal };
  };

  /**
   * Resolve in one pass what a query runs on (the lock lookup and the async
   * context hold are not free, and used on every query):
   * - `txContext`: the transaction the query runs in, of the transaction
   *   datasource or of the transaction callback the query is run in (the
   *   connection is shared),
   * - `connection`: the connection of the datasource, or the one of the manager
   *   held by the current async context,
   * - `lock`: the lock to take in shared mode, to wait for a running
   *   transaction. Undefined when the connection is already held: by the
   *   transaction datasource, or by the current async context (a transaction
   *   or `withConnectionLock()` callback),
   * - `provider`: the manager to get a connection from otherwise.
   */
  private readonly resolveSession = (): Session => {
    const connection = isConnectionProvider(this.db)
      ? getHeldConnection(this.db)
      : this.db;
    if (connection === undefined) {
      return {
        txContext: undefined,
        provider: this.db as DuckdbConnectionProvider,
      };
    }
    if (this.transactionContext !== undefined) {
      return {
        txContext: this.transactionContext,
        connection,
        lock: undefined,
      };
    }
    const lock = getConnectionLock(connection);
    const hold = getContextHold(lock);
    return {
      txContext: hold?.transaction,
      connection,
      lock: hold === undefined ? lock : undefined,
    };
  };

  /**
   * Wait for the connection of a query: for the end of a running transaction
   * with a single connection, for an available one with a manager.
   *
   * @throws {unknown} the abort reason when `signal` aborts meanwhile, or the error of the manager
   */
  private readonly acquireConnection = async (
    session: Session,
    params: {
      signal: AbortSignal | undefined;
      options: DuckdbPriorityOptions | undefined;
      logWait?: (waitMs: number, reason: string) => void;
    }
  ): Promise<AcquiredConnection> => {
    const { signal, options, logWait } = params;
    const start = Date.now();
    if ("provider" in session) {
      const {
        connection,
        release,
        signal: closeSignal,
      } = await this.acquireLease(
        session.provider,
        this.getAcquireOptions(options, signal)
      );
      const waitMs = Date.now() - start;
      if (waitMs > 0) {
        logWait?.(waitMs, "connection");
      }
      return { connection, release, closeSignal };
    }
    const { connection, lock } = session;
    const waited = lock?.isSharedBusy() === true;
    const release = await lock?.acquireShared(signal);
    if (waited) {
      logWait?.(Date.now() - start, "transaction");
    }
    return {
      connection,
      release,
      // already in the signal of the transaction
      closeSignal:
        session.txContext === undefined
          ? getLeaseSignal(connection)
          : undefined,
    };
  };
}

/**
 * Datasource received by the transaction callbacks, see `DuckdbTransactionDatasource`.
 */
class DuckdbTransactionDatasourceImpl
  extends DuckdbDatasource
  implements TransactionScopeInterface
{
  constructor(
    params: DuckdbDatasourceParams,
    context: DuckdbTransactionContext
  ) {
    super(params);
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
}

import {
  type AsyncQResult,
  type DatasourceDefaultOptions,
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
  type TransactionOptions,
  type TransactionOrThrowOptions,
  type TransactionQError,
  type TransactionSavepointInterface,
  type TransactionScopeInterface,
  type DatasourceFeatures,
  type QColumnModel,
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
  createStreamError,
  getDataOrThrow,
  getErrorMessage,
  getOneRowOrThrow,
  isDriverTransactionConflict,
  type QueryAttempt,
  runQueryWithRetry,
  runSavepoint,
  runTransaction,
  type SpanLogger,
  toOneRowQResult,
  type TransactionBeginContext,
  getSqlTransactionFeatures,
  createDriverColumnModel,
  type SqlDatabase,
} from "@flowblade/core/datasource";
import type { Logger } from "@logtape/logtape";
import type { Knex } from "knex";

import { bindStream } from "../internal/bind-stream.ts";
import {
  type CancellableConnection,
  endCancellableStream,
} from "../internal/end-cancellable-stream.ts";
import { endSqlServerStream } from "../internal/end-sql-server-stream.ts";
import {
  getKnexColumns,
  type SentKnexQuery,
} from "../internal/get-knex-columns.ts";
import { getKnexDatabase } from "../internal/get-knex-database.ts";
import { getSafeKnexErrorMessage } from "../internal/get-safe-knex-error-message.ts";
import {
  type NormalizedKnexResponse,
  normalizeKnexBuilderResponse,
  normalizeKnexRawResponse,
} from "../internal/normalize-knex-response.ts";
import { knexDefaultLogtapeLogger } from "../logger/knex-default-logtape-logger.ts";

type Params = {
  /**
   * The Knex instance (or transaction) to run the queries on.
   */
  connection: Knex;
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
   * Whether a driver error is a conflict with a concurrent transaction
   * (serialization failure, deadlock): reported as a "TRANSACTION_CONFLICT"
   * error by `transaction()`, and as a "QUERY_CONFLICT" by the queries run
   * outside of a transaction. Both are retried with the `retry` option.
   *
   * Defaults to recognize the Postgres ("40001", "40P01"), SQL Server (1205,
   * 3960) and MySQL (1213) errors.
   *
   * @example
   * ```typescript
   * // ie: also retry SQLite busy errors
   * isTransactionConflict: (error) =>
   *   (error as { code?: unknown }).code === "SQLITE_BUSY",
   * ```
   */
  isTransactionConflict?: (error: unknown) => boolean;
  /**
   * Default options, keyed by method name, the options passed per query win
   * (`query` and `stream` timeouts, `queryOrThrow`, `queryOneOrThrow` error
   * factories, the `query` and `transaction` retry policies).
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
   *   transaction: {
   *     // 0-500ms, 0-1s, 0-2s then 0-4s between the attempts
   *     retry: { maxAttempts: 5, baseDelayMs: 500 },
   *   },
   * }
   * ```
   */
  defaultOptions?: KnexDatasourceDefaultOptions;
};

/**
 * Options of `query()`, and of the methods running it.
 */
export type KnexQueryOptions = QueryOptions &
  RetryableQueryOptions & {
    /**
     * Whether the result metadata contains a `QColumnModel` (`meta.columnModel`), on
     * Postgres, MySQL and SQL Server.
     *
     * Defaults to the datasource `defaultOptions.query.includeColumns`, then to
     * `true`.
     */
    includeColumns?: boolean;
  };

/**
 * Datasource default options of the `KnexDatasource`: the core defaults plus
 * the `query()` options.
 */
export type KnexDatasourceDefaultOptions = DatasourceDefaultOptions & {
  /**
   * Default options of `query()`, also used by the methods running it
   * (`queryOrThrow()`, `queryOne()` and `queryOneOrThrow()`).
   */
  query?: Pick<KnexQueryOptions, "includeColumns" | "retry">;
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

/**
 * Knex query builder or raw query.
 */
export type KnexQuery = Knex.QueryBuilder | Knex.Raw;

type CompiledKnexQuery = {
  sql: string;
  bindings: readonly unknown[];
  method: string;
};

type IsAny<T> = 0 extends 1 & T ? true : false;

/**
 * Rows returned by a Knex query: the resolved array, the single row of
 * `first()` (wrapped in an array), or nothing for a write returning an
 * affected rows count. The `first()` row is typed `[] | [Row]` (no match).
 * A raw query (untyped) gives `unknown[]`, pass `TData` to type it.
 */
export type KnexInferRows<T extends KnexQuery> =
  IsAny<Awaited<T>> extends true
    ? unknown[]
    : Awaited<T> extends number
      ? []
      : Awaited<T> extends readonly unknown[]
        ? Awaited<T>
        : NonNullable<Awaited<T>> extends object
          ? [NonNullable<Awaited<T>>]
          : unknown[];

type KnexTransactionContext = TransactionBeginContext & {
  signal: AbortSignal | undefined;
  /** Running queries of the transaction (or of its savepoint) */
  pending: Set<PromiseLike<unknown>>;
  /** Streams not closed yet, closed when the transaction (or savepoint) ends */
  streams: Set<() => Promise<void>>;
};

/**
 * Datasource received by the `transaction()` / `transactionOrThrow()`
 * callbacks: a `KnexDatasource` running its queries in the transaction,
 * plus `rollback()` and the savepoints (`savepoint()` /
 * `savepointOrThrow()`). Nested transactions aren't supported, use a
 * savepoint.
 */
export type KnexTransactionDatasource = Omit<
  KnexDatasource,
  "transaction" | "transactionOrThrow"
> &
  TransactionScopeInterface &
  TransactionSavepointInterface<KnexTransactionDatasource>;

/**
 * Knex's `commit()` / `rollback()` promises can fulfill when the database
 * rejects the statement (ie: a deferred constraint failing on COMMIT): the
 * failure is only reported by `executionPromise`. Observe it as soon as the
 * transaction exists (no unhandled rejection) and await it once the
 * statement ran.
 */
const observeCompletion = (trx: Knex.Transaction): (() => Promise<void>) => {
  const completion: Promise<unknown> = Promise.resolve(
    trx.executionPromise as Promise<unknown>
  );
  completion.catch(() => undefined);
  return async () => {
    await completion;
  };
};

const isTransaction = (connection: Knex): connection is Knex.Transaction =>
  (connection as unknown as { isTransaction?: boolean }).isTransaction === true;

/** Longest delay of a timer, a longer one would fire immediately. */
const MAX_TIMER_MS = 2_147_483_647;

/** The signal of the query must abort first: its reason is the error. */
const CANCEL_TIMEOUT_MARGIN_MS = 10;

/** What `.timeout()` adds to a compiled query. */
type KnexTimeoutOptions = {
  timeout?: number | false;
  cancelOnTimeout?: boolean;
};

/**
 * Reject when the signal aborts. Knex only cancels a query after its timeout:
 * it otherwise keeps running on the database, and its connection is released
 * once it settles.
 *
 * In a transaction, the running query is added to `pending` until it settles:
 * the transaction waits for it before committing or rolling back (a driver
 * like tedious doesn't queue a request sent on a busy connection).
 *
 * @throws {unknown} the abort reason when the signal is (or gets) aborted, or the error of the query when it fails
 */
const raceAbort = async <T>(
  query: PromiseLike<T>,
  signal: AbortSignal | undefined,
  pending: Set<PromiseLike<unknown>> | undefined,
  reportLateFailure?: (error: unknown) => void
): Promise<T> => {
  if (signal === undefined && pending === undefined) {
    return await query;
  }
  signal?.throwIfAborted();
  // A Knex builder is a lazy thenable running its query on each `then()`:
  // subscribe only once (a second one would run the query twice).
  const running = Promise.resolve(query);
  // in a transaction: its end waits for the query, even when ignored
  pending?.add(running);
  void running
    .finally(() => {
      pending?.delete(running);
    })
    .catch(() => undefined);
  if (signal === undefined) {
    return await running;
  }
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  const onAbort = () => {
    reject(signal.reason);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  let abortedFirst = false;
  try {
    return await Promise.race([running, aborted]);
  } catch (error) {
    abortedFirst = signal.aborted && error === signal.reason;
    throw error;
  } finally {
    signal.removeEventListener("abort", onAbort);
    // a query ignored after an abort must not end up as an unhandled rejection,
    // and its driver error (ie: a deadlock) is still reported to the
    // transaction (the caller only got the abort)
    void running.catch((driverError: unknown) => {
      if (abortedFirst) {
        reportLateFailure?.(driverError);
      }
    });
  }
};

export class KnexDatasource
  implements
    DatasourceInterface,
    TransactionalDatasourceInterface<KnexTransactionDatasource>
{
  private readonly db: Knex;
  private readonly logger: Logger;
  private readonly logParams: boolean;
  private readonly spanLogger: SpanLogger;
  private readonly defaultOptions: KnexDatasourceDefaultOptions;
  private readonly isTransactionConflict: (error: unknown) => boolean;
  /**
   * Transaction datasource only: the transaction signal (combined with the
   * queries one), and the reporting of its queries to `runTransaction()`
   * (spans, failed queries prevent the commit).
   */
  protected transactionContext: KnexTransactionContext | undefined;

  /**
   * Return the Knex query builder (the Knex instance, or the transaction one
   * in a transaction callback).
   *
   * @example
   * ```typescript
   * import { KnexDatasource } from '@flowblade/source-knex';
   *
   * const ds = new KnexDatasource({ connection: db });
   *
   * const query = ds.queryBuilder('brand as b')
   *   .select('b.id', 'b.name')
   *   .where('b.created_at', '<', new Date())
   *   .orderBy('b.name', 'desc');
   * ```
   */
  public get queryBuilder(): Knex {
    return this.db;
  }

  constructor(params: Params) {
    assertValidDefaultTimeouts(params.defaultOptions);
    assertValidDefaultRetry(params.defaultOptions);
    this.db = params.connection;
    this.logger = params.logger ?? knexDefaultLogtapeLogger;
    this.logParams = params.logParams ?? true;
    this.spanLogger = createSpanLogger({
      logger: this.logger,
      source: "knex",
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
   * ```
   */
  get features(): DatasourceFeatures {
    const database = getKnexDatabase(this.getDialect());
    const isTransactionDatasource = isTransaction(this.db);
    return {
      ...getSqlTransactionFeatures(database),
      transactions: !isTransactionDatasource,
      savepoints: true,
      queryRetry: !isTransactionDatasource,
      // only after its `timeout`, not with a `signal`
      queryCancellation: false,
      streaming: true,
      streamCancellation: this.canCancelStream(
        database,
        isTransactionDatasource
      ),
      columnModel: database !== undefined && database !== "sqlite",
    };
  }

  /**
   * Return the underlying Knex instance (or transaction).
   *
   * Warning: using the underlying driver connection isn't recommended
   *          and not covered by api stability. Use at your own risks.
   */
  getConnection = (): Knex => this.db;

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
   * Accepts a Knex query builder or a `knex.raw()` query. The rows are
   * normalized whatever the dialect: the selected (or returned) rows, a
   * single row of `first()` wrapped in an array, and `affectedRows` in the
   * meta for the writes returning a count.
   *
   * A query still running after its `timeout` is cancelled (Postgres, MySQL) or
   * its connection is replaced (SQL Server, outside of a transaction). Knex
   * can't do it when `signal` aborts: the result is an "ABORTED" error but the
   * query keeps running on the database.
   *
   * Use `queryOrThrow()` to get the rows directly and throw on error instead.
   *
   * @example
   * ```typescript
   * import { KnexDatasource } from '@flowblade/source-knex';
   *
   * const ds = new KnexDatasource({ connection: db });
   * const query = ds.queryBuilder('brand as b')
   *   .select('b.id', 'b.name')
   *   .orderBy('b.name', 'desc');
   *
   * const { data, error, meta } = await ds.query(query, { name: 'getBrands' });
   *
   * if (error) {
   *   console.error(error.message, error.cause);
   *   return;
   * }
   * console.log(`${data.length} rows in ${meta.getTotalTimeMs()}ms`);
   * ```
   */
  query = async <
    TQuery extends KnexQuery,
    TData extends unknown[] = KnexInferRows<TQuery>,
  >(
    query: TQuery,
    options?: KnexQueryOptions
  ): AsyncQResult<TData, QueryQError> => {
    const result = this.runQueryWithRetry<TQuery, TData>(query, options);
    // in a transaction: it waits for the query, even when not awaited
    return await (this.transactionContext?.trackQuery(result) ?? result);
  };

  /**
   * Run a query, see `query()`.
   */
  private readonly runQueryWithRetry = async <
    TQuery extends KnexQuery,
    TData extends unknown[],
  >(
    query: TQuery,
    options: KnexQueryOptions | undefined
  ): AsyncQResult<TData, QueryQError> => {
    const timeout = options?.timeout ?? this.defaultOptions.query?.timeout;
    const queryOptions = {
      name: options?.name,
      timeout,
      includeColumns:
        options?.includeColumns ?? this.defaultOptions.query?.includeColumns,
    };
    const getSignal = () => this.getSignal(options, timeout);
    const retry = options?.retry;
    const defaultRetry = this.defaultOptions.query?.retry;
    if (
      this.isInTransaction(query) ||
      (retry === undefined && defaultRetry === undefined)
    ) {
      return await this.runQuery(query, queryOptions, { getSignal });
    }
    try {
      // one signal for all the attempts: the timeout isn't restarted
      const signal = getSignal();
      const startMs = performance.now();
      const snapshot = this.snapshot(query);
      return await runQueryWithRetry({
        run: (attempt) =>
          this.runQuery<TQuery, TData>(
            snapshot,
            {
              ...queryOptions,
              // what's left of it, Knex cancels the query at the end
              timeout:
                timeout === undefined
                  ? undefined
                  : Math.max(0, timeout - (performance.now() - startMs)),
            },
            { ...attempt, getSignal: () => signal }
          ),
        retry,
        defaultRetry,
        signal,
        log: {
          logger: this.logger,
          source: "knex",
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

  private readonly runQuery = async <
    TQuery extends KnexQuery,
    TData extends unknown[],
  >(
    query: TQuery,
    options: {
      name: string | undefined;
      timeout: number | undefined;
      includeColumns: boolean | undefined;
    },
    context: RunQueryContext
  ): AsyncQResult<TData, QueryQError> => {
    const { getSignal, retries = 0, onFailure } = context;
    const name = options?.name ?? "anonymous";
    let signal: AbortSignal | undefined;
    let span: QMetaSqlSpan | undefined;
    let timer: ReturnType<typeof createQueryTimer> | undefined;
    let release: (() => void) | undefined;

    try {
      signal = getSignal();
      const { sql, bindings, method } = query.toSQL() as CompiledKnexQuery;
      // QMeta takes its own frozen copy of the params
      span = createSqlSpan({ sql, params: bindings });
      if (retries > 0) {
        span.retries = retries;
      }
      timer = createQueryTimer(span);

      this.logger.debug(
        'Executing query "{queryName}"',
        this.spanLogger.props(name, span, "query")
      );
      this.transactionContext?.assertActive();

      // undoing an open savepoint would undo the query too: wait for its end
      if (this.transactionContext !== undefined) {
        release = await this.transactionContext.acquireTurn(signal);
      }

      let compiled: SentKnexQuery | undefined;
      const response: unknown = await raceAbort(
        this.prepare(query, {
          signal,
          timeout: options.timeout,
          onConnection: timer.start,
          onCompiled: (sent) => {
            compiled = sent;
          },
        }),
        signal,
        this.transactionContext?.pending,
        (driverError) => {
          this.transactionContext?.onQueryFailed(driverError);
        }
      );
      const { rows, affectedRows }: NormalizedKnexResponse =
        method === "raw"
          ? normalizeKnexRawResponse(response, this.getDialect())
          : normalizeKnexBuilderResponse(response, method);
      timer.stop();
      span.affectedRows = affectedRows;
      const columnModel =
        options.includeColumns === false
          ? undefined
          : this.createColumnModel(compiled, rows);

      this.logger.info(
        'Query "{queryName}" executed in {timeMs}ms, affected {affectedRows} row(s)',
        this.spanLogger.props(name, span, "query")
      );
      this.transactionContext?.addSpan(span);

      return createQResultSuccess(
        rows as TData,
        new QMeta({
          name,
          spans: span,
          ...(columnModel === undefined ? {} : { columnModel }),
        })
      );
    } catch (error) {
      timer?.fail();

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
        isConflict:
          signal?.aborted !== true && this.isQueryConflict(error, query),
      });
    } finally {
      release?.();
    }
  };

  /**
   * Run a query and return the rows and meta, it throws when the query fails.
   *
   * @example
   * ```typescript
   * const { data, meta } = await ds.queryOrThrow(
   *   ds.queryBuilder('brand').select('id', 'name')
   * );
   * ```
   */
  queryOrThrow = async <
    TQuery extends KnexQuery,
    TData extends unknown[] = KnexInferRows<TQuery>,
  >(
    query: TQuery,
    options?: KnexQueryOptions & QueryOrThrowOptions
  ): Promise<{
    data: TData;
    meta: QMeta;
  }> => {
    const result = await this.query<TQuery, TData>(query, options);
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
   *   ds.queryBuilder('brand').select('id', 'name').where('id', 1)
   * );
   * ```
   */
  queryOne = async <
    TQuery extends KnexQuery,
    TData extends unknown[] = KnexInferRows<TQuery>,
  >(
    query: TQuery,
    options?: KnexQueryOptions
  ): AsyncQResult<TData[number] | null, QueryOneQError> => {
    const result = await this.query<TQuery, TData>(query, options);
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
   *   ds.queryBuilder('brand').select('id', 'name').where('id', 1)
   * );
   * ```
   */
  queryOneOrThrow = async <
    TQuery extends KnexQuery,
    TData extends unknown[] = KnexInferRows<TQuery>,
    TDefault = never,
  >(
    query: TQuery,
    options?: KnexQueryOptions & QueryOneOrThrowOptions<TDefault>
  ): Promise<{
    data: TData[number] | TDefault;
    meta: QMeta;
  }> => {
    const result = await this.queryOne<TQuery, TData>(query, options);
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
   * Stream the rows of a query (Knex `.stream()`), without loading them all
   * in memory. The connection is released when the stream is consumed, when
   * the loop is left early or when `signal` aborts.
   *
   * A query still running when the loop is left early, or after a `timeout` or an
   * abort, is cancelled on Postgres, MySQL and SQL Server. In a transaction,
   * only on SQL Server: the end of the transaction waits for the query.
   *
   * Streaming needs driver support (ie: `pg-query-stream` for Postgres).
   * `chunkSize` is passed to the stream as its `highWaterMark` (rows
   * buffered) for the clients honoring it. Knex's `better-sqlite3` stream runs
   * `statement.all()` first: the whole result is buffered in memory, whatever
   * `chunkSize`.
   *
   * Unlike `query()`, errors are thrown while iterating: a `QErrors.QueryFailed`
   * (the driver error as cause), or a `QErrors.Aborted` when aborted with
   * `signal` (the abort reason as cause).
   *
   * @yields The rows of the query, one at a time.
   *
   * @throws {QErrors.QueryFailed} with the driver error as cause when the query fails (or when the transaction has already ended)
   * @throws {QErrors.Aborted} with the abort reason as cause when aborted
   *
   * @example
   * ```typescript
   * for await (const row of ds.stream(ds.queryBuilder('brand').select('*'))) {
   *   console.log(row);
   * }
   * ```
   */
  async *stream<
    TQuery extends KnexQuery,
    TData extends unknown[] = KnexInferRows<TQuery>,
  >(
    query: TQuery,
    options?: QueryStreamOptions
  ): AsyncIterableIterator<TData[0]> {
    const { chunkSize } = options ?? {};
    const signal = this.getSignal(options, this.defaultOptions.stream?.timeout);
    const name = options?.name ?? "anonymous";

    const { sql, bindings } = query.toSQL() as CompiledKnexQuery;
    // QMeta takes its own frozen copy of the params
    const span = createSqlSpan({ sql, params: bindings });
    const timer = createQueryTimer(span);

    this.logger.debug(
      'Streaming query "{queryName}"',
      this.spanLogger.props(name, span, "stream")
    );

    let rowCount = 0;
    let failed = false;
    let readable: ReturnType<Knex.QueryBuilder["stream"]> | undefined;
    // Knex releases the connection of a streamed query on the 'close' event
    // (emitted after the `closed` flag is set): wait for it
    let closed: Promise<void> | undefined;
    let closeStream: (() => Promise<void>) | undefined;

    try {
      this.transactionContext?.assertActive();
      signal?.throwIfAborted();
      // not kept: a savepoint can run in the loop of the stream
      if (this.transactionContext !== undefined) {
        const release = await this.transactionContext.acquireTurn(signal);
        release();
      }
      const prepared = this.prepare(query, {
        signal,
        onConnection: timer.start,
      });
      const bound = this.bindStream(prepared, (cause) => {
        this.logger.warn(
          'Streaming query "{queryName}" could not be cancelled on the database: {errorMessage}',
          {
            ...this.spanLogger.props(name, span, "stream"),
            errorMessage: this.getErrorMessage(cause),
          }
        );
      });
      readable = (bound?.query ?? prepared).stream(
        chunkSize === undefined ? {} : { highWaterMark: chunkSize }
      );
      const stream = readable;
      // aborted while waiting for a connection: Knex emits it once closed
      stream.on("error", () => undefined);
      // oxlint-disable-next-line promise/avoid-new -- no promise api for the stream 'close' event
      closed = new Promise<void>((resolve) => {
        stream.once("close", () => {
          resolve();
        });
      });
      // a transaction ending with the stream still open (ie: the callback
      // returned without consuming it) closes it before COMMIT / ROLLBACK
      closeStream = async () => {
        if (!stream.destroyed) {
          stream.destroy();
        }
        await closed;
        if (this.transactionContext !== undefined) {
          // the next query of the transaction is on the same connection
          await bound?.endQuery();
        }
      };
      this.transactionContext?.streams.add(closeStream);
      const onAbort = () => {
        readable?.destroy(signal?.reason as Error);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        for await (const row of readable) {
          rowCount++;
          yield row as TData[0];
        }
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }
    } catch (error) {
      failed = true;
      timer.fail();
      span.affectedRows = rowCount;

      const message = this.getErrorMessage(error);

      this.logger.error(
        'Streaming query "{queryName}" failed: {errorMessage}',
        {
          ...this.spanLogger.props(name, span, "stream"),
          errorMessage: message,
        }
      );
      this.transactionContext?.addSpan(span);
      this.transactionContext?.onQueryFailed(error);
      throw createStreamError(
        error,
        message,
        signal,
        signal?.aborted !== true && this.isQueryConflict(error, query)
      );
    } finally {
      // leaving the loop early or failing: release the connection
      if (closeStream !== undefined) {
        this.transactionContext?.streams.delete(closeStream);
        await closeStream();
      }
      if (!failed) {
        timer.stop();
        span.affectedRows = rowCount;
        this.logger.info(
          'Streaming query "{queryName}" executed in {timeMs}ms, streamed {affectedRows} row(s)',
          this.spanLogger.props(name, span, "stream")
        );
        this.transactionContext?.addSpan(span);
      }
    }
  }

  /**
   * Run `fn` in a transaction: committed when it resolves, rolled back when
   * it throws, when `tx.rollback()` is called or when a query of the
   * transaction fails (see `onFailedQuery`). It never throws, errors are
   * reported in the result (`TRANSACTION_FAILED`, `TRANSACTION_CONFLICT`,
   * `ROLLED_BACK`, `ABORTED`...), conflicts can be retried with `retry`.
   *
   * Run the queries with the `tx` datasource of the callback, and await them.
   *
   * @example
   * ```typescript
   * const { data, error } = await ds.transaction(async (tx) => {
   *   await tx.queryOrThrow(
   *     tx.queryBuilder('brand').insert({ name: 'Acme' })
   *   );
   *   return 'done';
   * }, { isolationLevel: 'serializable' });
   * ```
   */
  transaction = async <TData>(
    fn: (tx: KnexTransactionDatasource) => Promise<TData>,
    options?: TransactionOptions
  ): AsyncQResult<TData, TransactionQError> => {
    const { isolationLevel, accessMode } = options ?? {};

    return await runTransaction<
      {
        trx: Knex.Transaction;
        tx: KnexTransactionDatasourceImpl;
        completed: () => Promise<void>;
      },
      TData
    >({
      options,
      defaultRetry: this.defaultOptions.transaction?.retry,
      getErrorMessage: this.getErrorMessage,
      isConflictError: this.isTransactionConflict,
      log: { logger: this.logger, source: "knex" },
      /**
       * @throws {Error} when the datasource is already a transaction (nested transactions aren't supported)
       */
      begin: async (context) => {
        if (isTransaction(this.db)) {
          throw new Error(
            "Nested transactions are not supported, run the queries with the transaction datasource"
          );
        }
        const config: Knex.TransactionConfig = {
          ...(isolationLevel === undefined ? {} : { isolationLevel }),
          ...(accessMode === undefined
            ? {}
            : { readOnly: accessMode === "read only" }),
        };
        const trx = await this.db.transaction(config);
        // oxlint-disable-next-line no-use-before-define -- subclass, defined after its parent
        const tx = new KnexTransactionDatasourceImpl(
          {
            connection: trx,
            logger: this.logger,
            logParams: this.logParams,
            defaultOptions: this.defaultOptions,
          },
          {
            ...context,
            signal: options?.signal,
            pending: new Set(),
            streams: new Set(),
          }
        );
        return { trx, tx, completed: observeCompletion(trx) };
      },
      fn: ({ tx }) => fn(tx),
      commit: async ({ trx, tx, completed }) => {
        await tx.settlePending();
        // an aborted transaction is never committed (the abort reason makes
        // runTransaction() roll back)
        options?.signal?.throwIfAborted();
        await trx.commit();
        await completed();
      },
      rollback: async ({ trx, tx, completed }) => {
        await tx.settlePending();
        if (!trx.isCompleted()) {
          await trx.rollback();
          await completed();
        }
      },
    });
  };

  /**
   * Same as `transaction()` but returns the callback result and meta, and
   * throws when the transaction fails.
   *
   * Throws the error thrown by the callback as is, or a
   * `QErrors.TransactionConflict`, `QErrors.TransactionFailed` or
   * `QErrors.Aborted`. To throw your own error, pass an `onError` factory.
   */
  transactionOrThrow = async <TData>(
    fn: (tx: KnexTransactionDatasource) => Promise<TData>,
    options?: TransactionOrThrowOptions
  ): Promise<{ data: TData; meta: QMeta }> => {
    const result = await this.transaction(fn, options);
    return {
      data: getDataOrThrow(result, { onError: options?.onError }),
      meta: result.meta,
    };
  };

  /**
   * In a transaction, run the query on the transaction connection, even when
   * it was built with the parent Knex instance.
   *
   * Knex's `transacting()` changes the client of the query in place: an
   * execution-local copy is bound, the caller's query stays usable on its
   * parent connection (ie: once the transaction is completed).
   */
  private readonly bind = <TQuery extends KnexQuery>(query: TQuery): TQuery => {
    if (!isTransaction(this.db)) {
      return query;
    }
    // a query builder has `clone()`, a raw query doesn't: shallow copy
    const local =
      "clone" in query
        ? query.clone()
        : (Object.assign(
            Object.create(Object.getPrototypeOf(query) as object | null),
            query
          ) as Knex.Raw);
    return local.transacting(this.db) as TQuery;
  };

  /**
   * The query as it is now, for its retries: Knex changes a builder in place,
   * its owner can add a `where()` during the wait. It inherits from the query:
   * its event listeners are called, and its `timeout()` is kept.
   */
  private readonly snapshot = <TQuery extends KnexQuery>(
    query: TQuery
  ): TQuery => {
    const state = Object.entries("clone" in query ? query.clone() : query);
    return Object.assign(
      Object.create(query) as TQuery,
      // the ones of the event emitter
      Object.fromEntries(state.filter(([key]) => !key.startsWith("_event")))
    );
  };

  /**
   * The error message to log and report: without anything that could contain
   * a bound value when `logParams` is false (the driver error stays the
   * `cause` of the result).
   */
  protected readonly getErrorMessage = (error: unknown): string =>
    this.logParams ? getErrorMessage(error) : getSafeKnexErrorMessage(error);

  /**
   * The query to run once, checked when Knex has a connection for it:
   * - aborted while waiting for the connection, it isn't run,
   * - it's cancelled at the end of its timeout, to give the connection back.
   *   Knex can't do it for the abort of a `signal`.
   *
   * It inherits from the query, which isn't modified: its event listeners are
   * called.
   */
  private readonly prepare = <TQuery extends KnexQuery>(
    query: TQuery,
    params: {
      signal: AbortSignal | undefined;
      timeout?: number | undefined;
      /** The query has its connection, and runs now. */
      onConnection: () => void;
      /** Knex sends this object, and adds the response of the driver to it. */
      onCompiled?: (compiled: SentKnexQuery) => void;
    }
  ): TQuery => {
    const { signal, timeout = Infinity, onConnection, onCompiled } = params;
    const bound = this.bind(query);
    const endMs = performance.now() + timeout;
    const local = Object.create(bound) as TQuery;
    // called by Knex once it has the connection
    local.toSQL = (...args: Parameters<TQuery["toSQL"]>) => {
      signal?.throwIfAborted();
      onConnection();
      const compiled = bound.toSQL.apply(local, args) as Knex.Sql &
        KnexTimeoutOptions;
      const timeoutMs =
        Math.ceil(endMs - performance.now()) + CANCEL_TIMEOUT_MARGIN_MS;
      const mode = this.getTimeoutMode();
      if (
        mode !== undefined &&
        timeoutMs <= MAX_TIMER_MS &&
        // the one of the query builder
        !(Number(compiled.timeout) > 0 && Number(compiled.timeout) < timeoutMs)
      ) {
        compiled.timeout = timeoutMs;
        compiled.cancelOnTimeout = mode === "cancel";
      }
      onCompiled?.(compiled);
      return compiled;
    };
    return local;
  };

  /** Whether a stream is cancelled on the database when it's aborted. */
  private readonly canCancelStream = (
    database: SqlDatabase | undefined,
    isInTransaction: boolean
  ): boolean =>
    database === "mssql" ||
    ((database === "postgres" || database === "mysql") &&
      !isInTransaction &&
      this.getTimeoutMode() === "cancel");

  /**
   * The query to stream, ended when its stream is closed. Undefined when the
   * database doesn't need it (ie: SQLite reads all the rows first).
   */
  private readonly bindStream = <TQuery extends KnexQuery>(
    query: TQuery,
    onCancelFailed: (error: unknown) => void
  ): ReturnType<typeof bindStream<TQuery, never>> | undefined => {
    const database = getKnexDatabase(this.getDialect());
    if (database === "mssql") {
      return bindStream(query, endSqlServerStream);
    }
    if (database !== "postgres" && database !== "mysql") {
      return undefined;
    }
    const client = this.db.client as {
      cancelQuery: (connection: CancellableConnection) => Promise<unknown>;
    };
    return bindStream(
      query,
      endCancellableStream({
        database,
        mode: this.isInTransaction(query) ? undefined : this.getTimeoutMode(),
        cancelQuery: async (connection) => await client.cancelQuery(connection),
        onCancelFailed,
      })
    );
  };

  /**
   * The columns of a result. The query has succeeded: it can't fail anymore.
   */
  private readonly createColumnModel = (
    compiled: SentKnexQuery | undefined,
    rows: readonly unknown[]
  ): QColumnModel | undefined => {
    try {
      const source = getKnexColumns(
        getKnexDatabase(this.getDialect()),
        compiled?.response
      );
      const { config } = this.db.client as { config: Knex.Config };
      if (
        source === undefined ||
        // a write: Knex also selects its number of rows (@@rowcount)
        (source.database === "mssql" && rows.length === 0)
      ) {
        return undefined;
      }
      return createDriverColumnModel({
        source,
        rows,
        isTransformed: config.postProcessResponse !== undefined,
      });
    } catch (error) {
      this.logger.warn("The column model can't be created: {errorMessage}", {
        errorMessage: this.getErrorMessage(error),
      });
      return undefined;
    }
  };

  /**
   * How Knex ends a query after a timeout: it cancels it, or replaces its
   * connection when it can't. A transaction needs its connection, and a SQLite
   * one can be the only one of an in-memory database.
   *
   * It can't cancel with SQL Server, nor with a `connectionPool`: Knex doesn't know
   * its server, and would send the cancellation to the default one.
   */
  private readonly getTimeoutMode = (): "cancel" | "replace" | undefined => {
    const { canCancelQuery = false, config } = this.db.client as {
      canCancelQuery?: boolean;
      config: { connectionPool?: unknown };
    };
    if (canCancelQuery && config.connectionPool === undefined) {
      return "cancel";
    }
    return (canCancelQuery || this.getDialect() === "mssql") &&
      !isTransaction(this.db)
      ? "replace"
      : undefined;
  };

  private readonly getDialect = (): string | undefined =>
    (this.db.client as { dialect?: string }).dialect;

  /**
   * In a transaction, of the datasource, given as its connection, or set on the
   * query with `transacting()`.
   */
  private readonly isInTransaction = (query: KnexQuery): boolean =>
    this.transactionContext !== undefined ||
    this.db.isTransaction === true ||
    (query as { client?: { transacting?: boolean } }).client?.transacting ===
      true;

  /**
   * Whether running the query again is enough: in a transaction, the whole
   * transaction must run again.
   */
  private readonly isQueryConflict = (
    error: unknown,
    query: KnexQuery
  ): boolean =>
    !this.isInTransaction(query) && this.isTransactionConflict(error);

  /**
   * Combine the query signal and timeout with the transaction signal, if any.
   * @throws {RangeError} when the timeout is invalid
   */
  private readonly getSignal = (
    options: Pick<QueryOptions, "signal" | "timeout"> | undefined,
    defaultTimeout: number | undefined
  ): AbortSignal | undefined =>
    createQuerySignal({
      options,
      defaultTimeout,
      transactionSignal: this.transactionContext?.signal,
    });
}

/**
 * Datasource received by the transaction callbacks, see `KnexTransactionDatasource`.
 */
class KnexTransactionDatasourceImpl
  extends KnexDatasource
  implements
    TransactionScopeInterface,
    TransactionSavepointInterface<KnexTransactionDatasource>
{
  readonly #params: Params;

  constructor(params: Params, context: KnexTransactionContext) {
    super(params);
    this.#params = params;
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
   * Close the streams still open and wait for the queries still running
   * (ie: ignored after an abort).
   *
   * @internal
   */
  settlePending = async (): Promise<void> => {
    const streams = this.transactionContext?.streams;
    if (streams !== undefined) {
      await Promise.allSettled(
        [...streams].map(async (close) => await close())
      );
    }
    const pending = this.transactionContext?.pending;
    if (pending !== undefined) {
      await Promise.allSettled(pending);
    }
  };

  /**
   * Run `fn` in a savepoint of the transaction: released when it resolves,
   * rolled back to when it throws (the transaction continues).
   *
   * The other queries and savepoints of the transaction wait for its end:
   * undoing it would undo them too. In the callback, use the datasource it
   * receives, the one of the transaction is refused.
   *
   * @throws {Error} when the datasource isn't in a transaction
   */
  savepoint = async <TData>(
    fn: (tx: KnexTransactionDatasource) => Promise<TData>,
    options?: SavepointOptions
  ): AsyncQResult<TData> => {
    const context = this.transactionContext;
    if (context === undefined) {
      throw new Error("A savepoint requires a transaction");
    }
    const name = createSavepointName();
    const parent = this.getConnection() as Knex.Transaction;
    return await runSavepoint<
      {
        sp: Knex.Transaction;
        tx: KnexTransactionDatasourceImpl;
        completed: () => Promise<void>;
      },
      TData
    >({
      context,
      name,
      options,
      signal: context.signal,
      getErrorMessage: this.getErrorMessage,
      begin: async (spContext) => {
        // a nested Knex transaction is a savepoint
        const sp = await parent.transaction();
        const tx = new KnexTransactionDatasourceImpl(
          { ...this.#params, connection: sp },
          {
            ...spContext,
            signal: context.signal,
            pending: context.pending,
            streams: new Set(),
          }
        );
        return { sp, tx, completed: observeCompletion(sp) };
      },
      rollback: async ({ sp, tx, completed }) => {
        await tx.settlePending();
        if (!sp.isCompleted()) {
          await sp.rollback();
          await completed();
        }
      },
      release: async ({ sp, tx, completed }) => {
        await tx.settlePending();
        if (!sp.isCompleted()) {
          await sp.commit();
          await completed();
        }
      },
      fn: ({ tx }) => fn(tx),
    });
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
    fn: (tx: KnexTransactionDatasource) => Promise<TData>,
    options?: SavepointOrThrowOptions
  ): Promise<{ data: TData; meta: QMeta }> => {
    const result = await this.savepoint(fn, options);
    return {
      data: getDataOrThrow(result, { onError: options?.onError }),
      meta: result.meta,
    };
  };
}

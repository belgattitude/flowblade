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
  type QueryOneOrThrowOptions,
  type QueryOptions,
  type QueryOrThrowOptions,
  type QueryOneQError,
  type QueryQError,
  type QColumnModel,
  type QueryStreamOptions,
  type TransactionalDatasourceInterface,
  type TransactionOptions,
  type TransactionQError,
  type TransactionOrThrowOptions,
  type TransactionScopeInterface,
} from "@flowblade/core";
import {
  assertValidDefaultTimeouts,
  createQResultSuccess,
  createQueryFailure,
  createQuerySignal,
  createSpanLogger,
  createSqlSpan,
  createStreamError,
  getDataOrThrow,
  getErrorMessage,
  getOneRowOrThrow,
  runTransaction,
  type SpanLogger,
  toOneRowQResult,
} from "@flowblade/core/datasource";
import type { SqlTag } from "@flowblade/sql-tag";
import type { Logger } from "@logtape/logtape";

import { createDuckdbColumnModel } from "../column-model/create-duckdb-column-model.ts";
import { deduplicateColumnNames } from "../column-model/deduplicate-column-names.ts";
import { hasOuterJoin } from "../column-model/has-outer-join.ts";
import { stripStatementEnd } from "../column-model/mask-sql.ts";
import {
  type ConnectionHold,
  type DuckdbTransactionContext,
  getConnectionLock,
  getContextHold,
  type ReleaseLock,
  runWithHold,
  type SharedExclusiveLock,
} from "../internal/connection-lock.ts";
import { getResultColumnModel } from "../internal/get-result-columns.ts";
import { isDuckdbTransactionConflict } from "../internal/is-duckdb-transaction-conflict.ts";
import { runOnConnection } from "../internal/run-on-connection.ts";
import { duckdbDefaultLogtapeLogger } from "../logger/duckdb-default-logtape-logger.ts";

export type DuckdbDatasourceParams = {
  connection: DuckDBConnection;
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
   * import { createExponentialBackoff } from "@flowblade/core";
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
   *     // backoff: 0-100ms, 0-200ms then 0-400ms
   *     retry: {
   *       maxRetries: 3,
   *       delayMs: createExponentialBackoff({
   *         initialDelayMs: 100,
   *         jitter: "full",
   *       }),
   *     },
   *   },
   * }
   * ```
   */
  defaultOptions?: DuckdbDatasourceDefaultOptions;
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
  query?: Pick<DuckdbQueryOptions, "includeColumns">;
};

/**
 * Options of the DuckDB `transaction()`: DuckDB has no isolation levels
 * (always snapshot isolation), and a failed query always aborts the
 * transaction (no `onFailedQuery: "commit"`).
 */
export type DuckdbTransactionOptions = Omit<
  TransactionOptions,
  "isolationLevel" | "onFailedQuery"
>;

/**
 * Options of the DuckDB `transactionOrThrow()`.
 */
export type DuckdbTransactionOrThrowOptions = Omit<
  TransactionOrThrowOptions,
  "isolationLevel" | "onFailedQuery"
>;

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
 * Connection lock state of a query, see `DuckdbDatasource.resolveLockState()`.
 */
type LockState = {
  txContext: DuckdbTransactionContext | undefined;
  lock: SharedExclusiveLock | undefined;
};

export class DuckdbDatasource
  implements
    DatasourceInterface,
    TransactionalDatasourceInterface<DuckdbTransactionDatasource>
{
  private readonly db: DuckDBConnection;
  private readonly logger: Logger;
  private readonly logParams: boolean;
  private readonly spanLogger: SpanLogger;
  private readonly defaultOptions: DuckdbDatasourceDefaultOptions;
  /**
   * Transaction datasource only: reports its queries to `runTransaction()`
   * (spans, failed queries prevent the commit).
   */
  protected transactionContext: DuckdbTransactionContext | undefined;

  constructor(params: DuckdbDatasourceParams) {
    assertValidDefaultTimeouts(params.defaultOptions);
    this.db = params.connection;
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
   * Return the underlying DuckDB connection.
   *
   * Warning: using the underlying driver connection isn't recommended
   *          and not covered by api stability. Use at your own risks.
   */
  getConnection = (): DuckDBConnection => this.db;

  /**
   * Run a query and return a QResult object.
   *
   * It never throws: when the query fails, `error` holds a QError (message,
   * `code` "QUERY_FAILED" and the DuckDB error as `cause`, or `code`
   * "ABORTED" and the abort reason as `cause`) and `data` is undefined.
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
    const lockState = this.resolveLockState();
    const result = this.runQuery<TData>(rawQuery, options, lockState);
    // in a transaction: it waits for the query, even when not awaited
    return await (lockState.txContext?.trackQuery(result) ?? result);
  };

  /**
   * Run a query, see `query()`.
   */
  private readonly runQuery = async <TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options: DuckdbQueryOptions | undefined,
    { txContext, lock }: LockState
  ): AsyncQResult<TData, QueryQError> => {
    const name = options?.name ?? "anonymous";
    let signal: AbortSignal | undefined;
    const { sql, values: params } = compileQuery(rawQuery);
    const span = createSqlSpan({ sql, params });
    // reset once the lock is acquired: the span times the query only
    let start = Date.now();
    let releaseLock: ReleaseLock | undefined;
    try {
      signal = this.getSignal(
        options,
        txContext,
        this.defaultOptions.query?.timeout
      );
      this.logger.debug(
        'Executing query "{queryName}"',
        this.spanLogger.props(name, span, "query")
      );
      signal?.throwIfAborted();
      txContext?.assertActive();
      // Waits for a running transaction
      const lockWaitStart = Date.now();
      const waitsForLock = lock?.isSharedBusy() === true;
      releaseLock = await lock?.acquireShared(signal);
      if (waitsForLock) {
        const lockWaitMs = Date.now() - lockWaitStart;
        start = Date.now();
        this.logger.debug(
          'Query "{queryName}" waited {lockWaitMs}ms for a transaction',
          { ...this.spanLogger.props(name, span, "query"), lockWaitMs }
        );
      }
      const rows = await this.readAll(sql, params, signal);
      // Never return the results of an aborted query as complete
      signal?.throwIfAborted();
      span.affectedRows = rows.currentRowCount;
      const columnModel = this.shouldIncludeColumns(options)
        ? getResultColumnModel(rows)
        : undefined;
      span.timeMs = Date.now() - start;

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
      span.timeMs = Date.now() - start;
      const message = getErrorMessage(error);
      this.logger.error('Query "{queryName}" failed: {errorMessage}', {
        ...this.spanLogger.props(name, span, "query"),
        errorMessage: message,
      });
      txContext?.addSpan(span);
      txContext?.onQueryFailed(error);

      // The interrupt can make DuckDB fail before the abort check,
      // always report an aborted query with the abort reason as cause
      return createQueryFailure({
        error,
        message,
        signal,
        meta: new QMeta({ name, spans: span }),
      });
    } finally {
      releaseLock?.();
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
    options?: QueryStreamOptions
  ): AsyncIterableIterator<TData[number]> {
    const name = options?.name ?? "anonymous";
    // resolved once: the transaction the query runs in, and the lock to take
    const { txContext, lock } = this.resolveLockState();
    const signal = this.getSignal(
      options,
      txContext,
      this.defaultOptions.stream?.timeout
    );
    const { sql, values: params } = compileQuery(rawQuery);
    const span = createSqlSpan({ sql, params });
    // reset once the lock is acquired: the span times the query only
    let start = Date.now();

    this.logger.debug(
      'Streaming query "{queryName}"',
      this.spanLogger.props(name, span, "stream")
    );

    let rowCount = 0;
    let failed = false;
    let result: DuckDBResult | undefined;
    let releaseLock: ReleaseLock | undefined;

    try {
      signal?.throwIfAborted();
      txContext?.assertActive();
      // Held until the stream ends: a transaction waits for it
      const lockWaitStart = Date.now();
      const waitsForLock = lock?.isSharedBusy() === true;
      releaseLock = await lock?.acquireShared(signal);
      if (waitsForLock) {
        const lockWaitMs = Date.now() - lockWaitStart;
        start = Date.now();
        this.logger.debug(
          'Streaming query "{queryName}" waited {lockWaitMs}ms for a transaction',
          { ...this.spanLogger.props(name, span, "stream"), lockWaitMs }
        );
      }
      result = await runOnConnection(
        this.db,
        signal,
        async () => await this.db.stream(sql, params as DuckDBValue[])
      );
      const chunks = result.yieldRowObjectJson();
      const fetchChunk = async () => await chunks.next();
      let chunk = await runOnConnection(this.db, signal, fetchChunk);
      while (chunk.done !== true) {
        for (const row of chunk.value) {
          // The rows already fetched aren't delivered after an abort
          signal?.throwIfAborted();
          rowCount++;
          yield row as TData[number];
        }
        // oxlint-disable-next-line no-await-in-loop -- read in order
        chunk = await runOnConnection(this.db, signal, fetchChunk);
      }
      // An interrupted stream can end without error, never report it as complete
      signal?.throwIfAborted();
    } catch (error) {
      failed = true;
      span.timeMs = Date.now() - start;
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
      throw createStreamError(error, message, signal);
    } finally {
      // Since DuckDB 2.0, a stream not read to the end (break / return / failure)
      // blocks the connection until closed.
      try {
        result?.closeSync();
      } finally {
        releaseLock?.();
      }
      // Runs on completion, on early exit (break / return) and on failure,
      // the failure being already logged as an error above.
      if (!failed) {
        span.timeMs = Date.now() - start;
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
    options?: Pick<QueryOptions, "signal"> & {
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
    const lockState = this.resolveLockState();
    const described = this.describeColumnModel(rawQuery, options, lockState);
    // in a transaction: it waits for the description, even when not awaited,
    // and a failure is not committed
    return await (lockState.txContext?.trackQuery(described) ?? described);
  };

  /** Run a statement and read its rows, interrupted when `signal` aborts. */
  private readonly readAll = async (
    sql: string,
    params: unknown[],
    signal: AbortSignal | undefined
  ) =>
    await runOnConnection(
      this.db,
      signal,
      async () => await this.db.runAndReadAll(sql, params as DuckDBValue[])
    );

  /** Run a statement of a transaction (ie: COMMIT), never interrupted. */
  private readonly runStatement = async (sql: string): Promise<void> => {
    await runOnConnection(this.db, undefined, async () => {
      await this.db.run(sql);
    });
  };

  /**
   * The timeout of `stream()` set in the `defaultOptions`, for the code
   * running a stream to know when it ends.
   */
  readonly getDefaultStreamTimeout = (): number | undefined =>
    this.defaultOptions.stream?.timeout;

  private readonly describeColumnModel = async <TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options:
      | (Pick<QueryOptions, "signal"> & { includeNullable?: boolean })
      | undefined,
    { txContext, lock }: ReturnType<typeof this.resolveLockState>
  ): Promise<QColumnModel> => {
    const { sql, values: params } = compileQuery(rawQuery);
    const signal = this.getSignal(options, txContext);
    let releaseLock: ReleaseLock | undefined;
    try {
      signal?.throwIfAborted();
      txContext?.assertActive();
      releaseLock = await lock?.acquireShared(signal);
      const prepared = await runOnConnection(
        this.db,
        signal,
        async () => await this.db.prepare(sql)
      );
      try {
        const { names, types, described } = await this.readColumns(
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
      releaseLock?.();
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
    const result = await this.readAll(
      `SELECT * FROM (${inner}\n) LIMIT 0`,
      params,
      signal
    );
    const types = result.columnTypes();
    const describedResult = await this.readAll(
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
    sql: string,
    params: unknown[],
    columnCount: number,
    signal: AbortSignal | undefined,
    described?: Record<string, unknown>[]
  ): Promise<(boolean | undefined)[] | undefined> => {
    let rows = described;
    if (rows === undefined) {
      try {
        const result = await this.readAll(`DESCRIBE ${sql}`, params, signal);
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
    const accessMode = options?.accessMode;

    const result = await runTransaction<
      {
        tx: DuckdbTransactionDatasourceImpl;
        hold: ConnectionHold;
        releaseLock: ReleaseLock;
      },
      TData
    >({
      // DuckDB aborts the transaction on any failed query: a commit would
      // silently roll back
      options:
        options === undefined
          ? undefined
          : { ...options, onFailedQuery: "rollback" },
      defaultRetry: this.defaultOptions.transaction?.retry,
      isConflictError: isDuckdbTransactionConflict,
      log: { logger: this.logger, source: "duckdb" },
      /**
       * @throws {Error} when already in a transaction (nested transactions aren't supported)
       * @throws {Error} when the connection is held by this async context (ie: in a `withConnectionLock()` callback)
       * @throws {Error} when an `isolationLevel` is set, DuckDB doesn't support it
       * @throws {unknown} the error of the `BEGIN TRANSACTION` statement (the lock is released), or the abort reason when `signal` aborts while waiting for the lock
       */
      begin: async (context) => {
        const lock = getConnectionLock(this.db);
        const contextHold = getContextHold(lock);
        if (
          this.transactionContext !== undefined ||
          contextHold?.transaction !== undefined
        ) {
          throw new Error(
            "Nested transactions are not supported, run the queries with the transaction datasource"
          );
        }
        if (contextHold !== undefined) {
          // would wait for the lock held by this async context forever
          throw new Error(
            "Can't begin a transaction while the connection is held by this async context (ie: in a withConnectionLock() callback)"
          );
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
        const releaseLock = await lock.acquireExclusive(options?.signal);
        try {
          await this.runStatement(
            accessMode === "read only"
              ? "BEGIN TRANSACTION READ ONLY"
              : "BEGIN TRANSACTION"
          );
        } catch (error) {
          releaseLock();
          throw error;
        }
        // oxlint-disable-next-line no-use-before-define -- subclass, defined after its parent
        const tx = new DuckdbTransactionDatasourceImpl(
          {
            connection: this.db,
            logger: this.logger,
            logParams: this.logParams,
            defaultOptions: this.defaultOptions,
          },
          { ...context, signal: options?.signal }
        );
        // The callback holds the connection: in its async context, the
        // queries of the datasources on this connection run in the transaction
        const hold: ConnectionHold = {
          lock,
          released: false,
          transaction: { ...context, signal: options?.signal },
        };
        return { tx, hold, releaseLock };
      },
      fn: ({ tx, hold }) => runWithHold(hold, () => fn(tx)),
      commit: async ({ hold, releaseLock }) => {
        // On failure, runTransaction() rolls back and releases the lock
        await this.runStatement("COMMIT");
        hold.released = true;
        releaseLock();
      },
      rollback: async ({ hold, releaseLock }) => {
        try {
          await this.runStatement("ROLLBACK");
        } finally {
          hold.released = true;
          releaseLock();
        }
      },
    });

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
      transactionSignal: txContext?.signal,
    });

  /**
   * Resolve in one pass the connection lock state of a query (the lock
   * lookup and the async context hold are not free, and used on every query):
   * - `txContext`: the transaction the query runs in, of the transaction
   *   datasource or of the transaction callback the query is run in (the
   *   connection is shared),
   * - `lock`: the lock to take in shared mode, to wait for a running
   *   transaction. Undefined when the connection is already held: by the
   *   transaction datasource, or by the current async context (a transaction
   *   or `withConnectionLock()` callback).
   */
  private readonly resolveLockState = (): LockState => {
    if (this.transactionContext !== undefined) {
      return { txContext: this.transactionContext, lock: undefined };
    }
    const lock = getConnectionLock(this.db);
    const hold = getContextHold(lock);
    return {
      txContext: hold?.transaction,
      lock: hold === undefined ? lock : undefined,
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

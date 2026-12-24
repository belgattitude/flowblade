import type { DBSQLClient } from "@databricks/sql";
import {
  type AsyncQResult,
  type DatasourceDefaultOptions,
  type DatasourceInterface,
  QMeta,
  type QueryOneOrThrowOptions,
  type QueryOneQError,
  type QueryOptions,
  type QueryOrThrowOptions,
  type QueryQError,
  type QueryStreamOptions,
  type DatasourceFeatures,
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
  getOneRowOrThrow,
  type SpanLogger,
  toOneRowQResult,
} from "@flowblade/core/datasource";
import type { SqlTag } from "@flowblade/sql-tag";
import type { Logger } from "@logtape/logtape";

import { iterateUntilAborted, raceAbort } from "../internal/abortable.ts";
import { getDatabricksErrorMessage } from "../internal/get-databricks-error-message.ts";
import { databricksDefaultLogtapeLogger } from "../logger/databricks-default-logtape-logger.ts";

/**
 * The session returned by `client.openSession()` of `@databricks/sql`.
 */
export type DatabricksSession = Awaited<ReturnType<DBSQLClient["openSession"]>>;

type DatabricksOperation = Awaited<
  ReturnType<DatabricksSession["executeStatement"]>
>;

/**
 * Anything with the `sql` (positional `?` placeholders) and the `values` of
 * an `SqlTag`.
 */
type SqlTagInformation = {
  sql: string;
  values: unknown[];
};

const compileQuery = (
  query: SqlTag<unknown> | SqlTagInformation
): SqlTagInformation =>
  "compile" in query ? query.compile({ dialect: "databricks" }) : query;

/**
 * Options of a Databricks statement, on top of the core query options.
 */
export type DatabricksQueryOptions = QueryOptions & {
  /**
   * Number of seconds after which the statement times out on the server,
   * `timeout` (milliseconds) cancels it from the client.
   * Only effective on compute clusters, for a SQL warehouse set the
   * `STATEMENT_TIMEOUT` configuration instead.
   */
  queryTimeout?: number;
  /**
   * Query tags of the statement (key/value pairs), visible in the query
   * history and the system tables of Databricks.
   */
  queryTags?: Record<string, string>;
};

/**
 * Options of `stream()`: the core ones plus the Databricks statement options.
 */
export type DatabricksQueryStreamOptions = QueryStreamOptions &
  Pick<DatabricksQueryOptions, "queryTimeout" | "queryTags">;

/**
 * Datasource default options of the `DatabricksDatasource`: the core defaults
 * (without `transaction`, Databricks transactions aren't supported) plus the
 * statement options of `query()` and `stream()`.
 */
export type DatabricksDatasourceDefaultOptions = Omit<
  DatasourceDefaultOptions,
  "transaction"
> & {
  /**
   * Default options of `query()`, also used by the methods running it
   * (`queryOrThrow()`, `queryOne()` and `queryOneOrThrow()`) and by
   * `stream()`, except the `timeout` (see `stream`). The options passed per
   * query win.
   */
  query?: Pick<DatabricksQueryOptions, "queryTimeout" | "queryTags">;
};

export type DatabricksDatasourceParams = {
  /**
   * An open Databricks SQL session, the one returned by
   * `client.openSession()` of `@databricks/sql`. Its lifecycle (open, close,
   * reconnection, authentication) is yours.
   */
  connection: DatabricksSession;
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
   * `query` is used by `query()` and the methods running it
   * (`queryOrThrow()`, `queryOne()`, `queryOneOrThrow()`) and by `stream()`;
   * `queryOrThrow` and `queryOneOrThrow` (error factories) only by the named
   * method.
   *
   * @example
   * ```typescript
   * const ds = new DatabricksDatasource({
   *   connection: session,
   *   defaultOptions: {
   *     query: { queryTags: { app: "billing" } },
   *     // Used by queryOneOrThrow() only, queryOne() never throws
   *     queryOneOrThrow: {
   *       onNoResult: ({ error }) =>
   *         new HttpNotFound({ message: "Resource not found", cause: error }),
   *     },
   *   },
   * });
   * ```
   */
  defaultOptions?: DatabricksDatasourceDefaultOptions;
};

const databricksFeatures: DatasourceFeatures = {
  transactions: false,
  savepoints: false,
  isolationLevels: [],
  accessMode: false,
  queryRetry: false,
  queryCancellation: true,
  streaming: true,
  streamCancellation: true,
  columnModel: false,
};

/**
 * Datasource for Databricks SQL (`@databricks/sql`): run statements on a
 * SQL warehouse or a cluster and get a `QResult` (rows, error, metadata)
 * instead of exceptions, or stream the rows.
 *
 * Queries are written with the `sql` tag of `@flowblade/sql-tag`, the values
 * are sent as positional parameters (`?`), never interpolated in the SQL.
 *
 * Databricks transactions aren't supported by the driver: there is no
 * `transaction()`.
 *
 * @example
 * ```typescript
 * import { DBSQLClient } from "@databricks/sql";
 * import { DatabricksDatasource, sql } from "@flowblade/source-databricks-sql";
 *
 * const client = new DBSQLClient();
 * await client.connect({
 *   host: process.env.DATABRICKS_HOST!,
 *   path: process.env.DATABRICKS_HTTP_PATH!,
 *   token: process.env.DATABRICKS_TOKEN!,
 * });
 * const session = await client.openSession();
 *
 * const ds = new DatabricksDatasource({ connection: session });
 * const { data, error } = await ds.query(
 *   sql<{ id: number; name: string }>`SELECT id, name FROM main.shop.product`
 * );
 * ```
 */
export class DatabricksDatasource implements DatasourceInterface {
  private readonly session: DatabricksSession;
  private readonly logger: Logger;
  private readonly spanLogger: SpanLogger;
  private readonly defaultOptions: DatabricksDatasourceDefaultOptions;

  constructor(params: DatabricksDatasourceParams) {
    assertValidDefaultTimeouts(params.defaultOptions);
    this.session = params.connection;
    this.logger = params.logger ?? databricksDefaultLogtapeLogger;
    this.spanLogger = createSpanLogger({
      logger: this.logger,
      source: "databricks",
      logParams: params.logParams ?? true,
    });
    this.defaultOptions = params.defaultOptions ?? {};
  }

  /**
   * What the datasource supports.
   *
   * @example
   * ```typescript
   * ds.features.transactions; // false
   * ```
   */
  get features(): DatasourceFeatures {
    return databricksFeatures;
  }

  /**
   * Return the underlying Databricks session.
   *
   * Warning: using the underlying driver connection isn't recommended
   *          and not covered by api stability. Use at your own risks.
   */
  getConnection = (): DatabricksSession => this.session;

  /**
   * Run a query and return a QResult object.
   *
   * It never throws: when the query fails, `error` holds a QError (message,
   * `code` "QUERY_FAILED" and the driver error as `cause`, or `code`
   * "ABORTED" and the abort reason as `cause`) and `data` is undefined.
   * `meta` is always present (sql, params, timing, affected rows...).
   *
   * The result is a discriminated union: checking `error` narrows `data`,
   * even after destructuring.
   *
   * Rows are the objects delivered by the driver (keyed by column name, with
   * its value conversions: dates, decimals as numbers...). Columns sharing a
   * name overwrite each other, alias them. The `affectedRows` of the span is
   * the number of rows returned (a DML statement returns one row holding the
   * count).
   *
   * When aborted with `signal`, the statement is cancelled on Databricks and
   * the error (`code` "ABORTED") holds the abort reason as `cause`.
   *
   * Use `queryOrThrow()` to get the rows directly and throw on error instead.
   *
   * @example
   * ```typescript
   * import { DatabricksDatasource, sql } from "@flowblade/source-databricks-sql";
   *
   * const ds = new DatabricksDatasource({ connection: session });
   * const result = await ds.query(
   *   sql<{ id: number }>`SELECT id FROM main.shop.product WHERE brand = ${brand}`,
   *   { name: "getProducts", signal: AbortSignal.timeout(30_000) }
   * );
   * const { data, error, meta } = result;
   *
   * if (error) {
   *   // error: QError, data: undefined
   *   console.error(error.code, error.message, error.cause);
   *   return;
   * }
   * // data is narrowed to { id: number }[]
   * console.log(`${data.length} rows in ${meta.getTotalTimeMs()}ms`);
   *
   * // Send the result to a client, the error cause (driver internals) is left out
   * return Response.json(result.toJsonifiable());
   * ```
   */
  query = async <TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options?: DatabricksQueryOptions
  ): AsyncQResult<TData, QueryQError> => {
    const name = options?.name ?? "anonymous";
    let signal: AbortSignal | undefined;
    const { sql, values: params } = compileQuery(rawQuery);
    const span = createSqlSpan({ sql, params });
    const start = Date.now();
    let operation: DatabricksOperation | undefined;
    // Cancels the statement running on Databricks when aborted
    const onAbort = () => {
      void this.cancel(operation);
    };
    try {
      signal = createQuerySignal({
        options,
        defaultTimeout: this.defaultOptions.query?.timeout,
      });
      this.logger.debug(
        'Executing query "{queryName}"',
        this.spanLogger.props(name, span, "query")
      );
      signal?.throwIfAborted();
      signal?.addEventListener("abort", onAbort, { once: true });
      operation = await this.submit(
        sql,
        this.getStatementOptions(params, options),
        signal
      );
      // The abort happened while submitting: nothing could be cancelled yet
      signal?.throwIfAborted();
      const rows = (await raceAbort(operation.fetchAll(), signal)) as TData;
      // Released before the last abort check: an abort during the cleanup
      // must not return the rows as complete
      await raceAbort(this.close(operation), signal);
      operation = undefined;
      // Never return the results of an aborted query as complete
      signal?.throwIfAborted();
      span.affectedRows = rows.length;
      span.timeMs = Date.now() - start;

      this.logger.info(
        'Query "{queryName}" executed in {timeMs}ms, affected {affectedRows} row(s)',
        this.spanLogger.props(name, span, "query")
      );
      return createQResultSuccess(rows, new QMeta({ name, spans: span }));
    } catch (error) {
      span.timeMs = Date.now() - start;
      const message = getDatabricksErrorMessage(error);
      this.logger.error('Query "{queryName}" failed: {errorMessage}', {
        ...this.spanLogger.props(name, span, "query"),
        errorMessage: message,
      });
      // The cancellation can make Databricks fail before the abort check,
      // always report an aborted query with the abort reason as cause
      return createQueryFailure({
        error,
        message,
        signal,
        meta: new QMeta({ name, spans: span }),
      });
    } finally {
      signal?.removeEventListener("abort", onAbort);
      await this.release(operation, signal);
    }
  };

  /**
   * Run a query and return the rows directly, or throw when it fails.
   *
   * Throws a `QErrors.QueryFailed` (message prefixed with "Query failed: ",
   * the driver error as `cause`), or a `QErrors.Aborted` when aborted with
   * `signal` (the abort reason as `cause`). To throw your own error, pass
   * an `onError` factory, per query or for the whole datasource with the
   * `defaultOptions.queryOrThrow` param.
   *
   * Use `query()` to handle errors without try/catch.
   *
   * @example
   * ```typescript
   * const ds = new DatabricksDatasource({ connection: session });
   * try {
   *   const { data, meta } = await ds.queryOrThrow(
   *     sql<{ id: number }>`SELECT id FROM main.shop.product`
   *   );
   *   console.log(`${data.length} rows in ${meta.getTotalTimeMs()}ms`);
   * } catch (e) {
   *   // ie: "Query failed: [TABLE_OR_VIEW_NOT_FOUND] The table or view ... cannot be found"
   *   console.error(e);
   * }
   * ```
   */
  queryOrThrow = async <TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options?: DatabricksQueryOptions & QueryOrThrowOptions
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
   * Run a query and return its single row, or null when there is none.
   *
   * It never throws: when the query fails, `error` holds a QError, and when
   * it returns more than one row `error.code` is "TOO_MANY_RESULTS". The
   * query isn't rewritten, bound it in SQL (`LIMIT 2`) when it isn't
   * constrained by a unique key.
   *
   * @example
   * ```typescript
   * const { data, error } = await ds.queryOne(
   *   sql<{ id: number; name: string }>`SELECT id, name FROM main.shop.product WHERE id = ${1} LIMIT 2`
   * );
   * // data: { id: number; name: string } | null
   * ```
   */
  queryOne = async <TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options?: DatabricksQueryOptions
  ): AsyncQResult<TData[number] | null, QueryOneQError> => {
    const result = await this.query<TData>(rawQuery, options);
    if (result.error === undefined) {
      this.spanLogger.logRowCount(result.meta, result.data.length);
    }
    return toOneRowQResult(result);
  };

  /**
   * Run a query expecting exactly one row and return it, or throw.
   *
   * Throws `QErrors.NoResult` when there is no row (unless `defaultValue` is
   * given), `QErrors.TooManyResults` for several, and `QErrors.QueryFailed` /
   * `QErrors.Aborted` as `queryOrThrow()`. The error factories (`onError`,
   * `onNoResult`, `onTooManyResults`) replace them, per query or in
   * `defaultOptions.queryOneOrThrow`.
   *
   * @example
   * ```typescript
   * const { data } = await ds.queryOneOrThrow(
   *   sql<{ id: number }>`SELECT id FROM main.shop.product WHERE id = ${1} LIMIT 2`
   * );
   * ```
   */
  queryOneOrThrow = async <TData extends unknown[], TDefault = never>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options?: DatabricksQueryOptions & QueryOneOrThrowOptions<TDefault>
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
    return { data, meta: result.meta };
  };

  /**
   * Stream the rows of a query, without loading them all in memory: they are
   * fetched by chunks (`chunkSize` rows, the driver default when not set).
   *
   * Throws a `QErrors.QueryFailed` (the driver error as `cause`), or a
   * `QErrors.Aborted` when aborted with `signal` (the abort reason as
   * `cause`, the statement is cancelled). The statement is closed when the
   * stream ends, on early exit (`break`) and on failure. The span of the
   * stream is only logged: a stream has no result meta.
   *
   * @example
   * ```typescript
   * const ds = new DatabricksDatasource({ connection: session });
   * for await (const row of ds.stream(
   *   sql<{ id: number }>`SELECT id FROM main.shop.product`,
   *   { chunkSize: 5000 }
   * )) {
   *   console.log(row.id);
   * }
   * ```
   *
   * @yields Each row of the query result as it is streamed.
   * @throws QErrors.QueryFailed with the driver error as cause when the query fails, QErrors.Aborted with the abort reason as cause when aborted.
   */
  async *stream<TData extends unknown[]>(
    rawQuery: SqlTag<TData> | SqlTagInformation,
    options?: DatabricksQueryStreamOptions
  ): AsyncIterableIterator<TData[number]> {
    const name = options?.name ?? "anonymous";
    const signal = createQuerySignal({
      options,
      defaultTimeout: this.defaultOptions.stream?.timeout,
    });
    const { sql, values: params } = compileQuery(rawQuery);
    const span = createSqlSpan({ sql, params });
    const start = Date.now();
    let operation: DatabricksOperation | undefined;
    const onAbort = () => {
      void this.cancel(operation);
    };

    this.logger.debug(
      'Streaming query "{queryName}"',
      this.spanLogger.props(name, span, "stream")
    );

    let rowCount = 0;
    let failed = false;
    try {
      signal?.throwIfAborted();
      signal?.addEventListener("abort", onAbort, { once: true });
      operation = await this.submit(
        sql,
        this.getStatementOptions(params, options),
        signal
      );
      signal?.throwIfAborted();
      const rows = operation.iterateRows(
        options?.chunkSize === undefined ? {} : { maxRows: options.chunkSize }
      );
      for await (const row of iterateUntilAborted(rows, signal)) {
        // Also stops between rows, when the cancellation didn't hit a fetch
        signal?.throwIfAborted();
        rowCount++;
        yield row as TData[number];
      }
      // Released before the last abort check, see query()
      await raceAbort(this.close(operation), signal);
      operation = undefined;
      // A cancelled stream can end without error, never report it as complete
      signal?.throwIfAborted();
    } catch (error) {
      failed = true;
      span.timeMs = Date.now() - start;
      span.affectedRows = rowCount;
      const message = getDatabricksErrorMessage(error);
      this.logger.error(
        'Streaming query "{queryName}" failed: {errorMessage}',
        {
          ...this.spanLogger.props(name, span, "stream"),
          errorMessage: message,
        }
      );
      // always report an aborted stream with the abort reason as cause
      throw createStreamError(error, message, signal);
    } finally {
      signal?.removeEventListener("abort", onAbort);
      await this.release(operation, signal);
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
    }
  }

  /**
   * The options of `executeStatement()`: the positional parameters, and the
   * statement options (per query wins over the datasource defaults).
   */
  private readonly getStatementOptions = (
    params: unknown[],
    options:
      | Pick<DatabricksQueryOptions, "queryTimeout" | "queryTags">
      | undefined
  ): NonNullable<Parameters<DatabricksSession["executeStatement"]>[1]> => {
    const defaults = this.defaultOptions.query;
    const queryTimeout = options?.queryTimeout ?? defaults?.queryTimeout;
    const queryTags = options?.queryTags ?? defaults?.queryTags;
    return {
      ordinalParameters: params as never[],
      ...(queryTimeout === undefined ? {} : { queryTimeout }),
      ...(queryTags === undefined ? {} : { queryTags }),
    };
  };

  /**
   * Submit a statement. The driver can't abort the submission: when `signal`
   * aborts, stop waiting and cancel the statement once it's there.
   *
   * @throws {unknown} the error of the driver, or the abort reason
   */
  private readonly submit = async (
    sql: string,
    statementOptions: ReturnType<typeof this.getStatementOptions>,
    signal: AbortSignal | undefined
  ): Promise<DatabricksOperation> => {
    const submitted = this.session.executeStatement(sql, statementOptions);
    try {
      return await raceAbort(submitted, signal);
    } catch (error) {
      if (signal?.aborted === true) {
        void this.discard(submitted);
      }
      throw error;
    }
  };

  /** Cancel and release a statement nobody waits for anymore. */
  private readonly discard = async (
    submitted: Promise<DatabricksOperation>
  ): Promise<void> => {
    try {
      const operation = await submitted;
      await this.cancel(operation);
      await this.close(operation);
    } catch (error) {
      this.logger.debug("Aborted statement failed: {errorMessage}", {
        errorMessage: getDatabricksErrorMessage(error),
      });
    }
  };

  /**
   * Cancel a running statement, the failure to do so (ie: already finished)
   * is only logged: the abort is reported through the signal.
   */
  private readonly cancel = async (
    operation: DatabricksOperation | undefined
  ): Promise<void> => {
    try {
      await operation?.cancel();
    } catch (error) {
      this.logger.debug("Could not cancel the statement: {errorMessage}", {
        errorMessage: getDatabricksErrorMessage(error),
      });
    }
  };

  /**
   * Release the statement at the end of a call, never throws. It goes on in the
   * background once `signal` aborts: the driver might not answer.
   */
  private readonly release = async (
    operation: DatabricksOperation | undefined,
    signal: AbortSignal | undefined
  ): Promise<void> => {
    try {
      await raceAbort(this.close(operation), signal);
    } catch {
      // aborted, the outcome of the call is already known
    }
  };

  /**
   * Release the statement on Databricks, never throws: the result of the
   * query is already known.
   */
  private readonly close = async (
    operation: DatabricksOperation | undefined
  ): Promise<void> => {
    try {
      await operation?.close();
    } catch (error) {
      this.logger.debug("Could not close the statement: {errorMessage}", {
        errorMessage: getDatabricksErrorMessage(error),
      });
    }
  };
}

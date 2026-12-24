import type {
  DatasourceDefaultOptions,
  QueryOptions,
} from "../datasource/datasource.interface";
import { QAbortedError } from "../errors/q-aborted-error";
import { QQueryConflictError } from "../errors/q-query-conflict-error";
import { QQueryFailedError } from "../errors/q-query-failed-error";
import type { QMeta, QMetaSqlSpan } from "../meta/q-meta";
import type { QResult } from "../query-result/q-result";
import type { QueryQError } from "../query-result/types";
import { createQResultError } from "./datasource.factories";
import type { TransactionLogger } from "./transaction.factories";

const toSafeString = (value: unknown): string => {
  try {
    return String(value);
  } catch {
    // ie: Object.create(null) has no toString
    return "Unknown error";
  }
};

/**
 * Return the message of a thrown value: the message of an Error, a thrown
 * string as is, the joined messages of an array of errors (ie: tedious
 * throws arrays), "Unknown error" for anything else.
 *
 * @example
 * ```typescript
 * getErrorMessage(new Error("Invalid column")); // "Invalid column"
 * getErrorMessage([new Error("first"), "second"]); // "first; second"
 * getErrorMessage({ reason: "?" }); // "Unknown error"
 * ```
 */
export const getErrorMessage = (error: unknown): string => {
  if (Array.isArray(error)) {
    return error
      .map((e) => (e instanceof Error ? e.message : toSafeString(e)))
      .join("; ");
  }
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  return "Unknown error";
};

/**
 * Combine the signal of a query with the one of its transaction, if any.
 *
 * @example
 * ```typescript
 * const signal = combineSignals(options?.signal, this.transactionContext?.signal);
 * ```
 */
export const combineSignals = (
  signal: AbortSignal | undefined,
  transactionSignal: AbortSignal | undefined
): AbortSignal | undefined => {
  if (transactionSignal === undefined || signal === undefined) {
    return signal ?? transactionSignal;
  }
  return AbortSignal.any([signal, transactionSignal]);
};

/** Longest delay of a timer, a longer one would fire immediately. */
const maxTimeoutMs = 2_147_483_647;

/**
 * Check a `timeout` option.
 *
 * @throws {RangeError} when it isn't an integer between 0 and 2147483647 (24 days), or `Infinity`
 */
const assertValidTimeout = (timeout: number | undefined): void => {
  if (
    timeout !== undefined &&
    timeout !== Infinity &&
    !(Number.isInteger(timeout) && timeout >= 0 && timeout <= maxTimeoutMs)
  ) {
    throw new RangeError(
      `Invalid timeout '${String(timeout)}', expected a number of milliseconds (an integer between 0 and ${maxTimeoutMs}) or Infinity`
    );
  }
};

/**
 * Check the default timeouts of a datasource, to fail early in its
 * constructor.
 *
 * @throws {RangeError} when `query.timeout` or `stream.timeout` is invalid
 *
 * @example
 * ```typescript
 * constructor(params: Params) {
 *   assertValidDefaultTimeouts(params.defaultOptions);
 * }
 * ```
 */
export const assertValidDefaultTimeouts = (
  defaultOptions: Pick<DatasourceDefaultOptions, "query" | "stream"> | undefined
): void => {
  assertValidTimeout(defaultOptions?.query?.timeout);
  assertValidTimeout(defaultOptions?.stream?.timeout);
};

/**
 * Create the signal of a query from its `signal` and `timeout` options, the
 * default timeout of the datasource and the signal of the transaction, if any.
 * The first one to abort gives the reason, a `TimeoutError` for the timeout.
 *
 * The timeout starts when it's called. Its timer doesn't keep the process
 * alive: a script with nothing else pending can exit before it fires.
 *
 * @throws {RangeError} when the timeout is invalid: call it in the `try` of a `query()`, which never throws
 *
 * @example
 * ```typescript
 * const signal = createQuerySignal({
 *   options,
 *   defaultTimeout: this.defaultOptions.query?.timeout,
 *   transactionSignal: this.transactionContext?.signal,
 * });
 * ```
 */
export const createQuerySignal = ({
  options,
  defaultTimeout,
  transactionSignal,
}: {
  options: Pick<QueryOptions, "signal" | "timeout"> | undefined;
  defaultTimeout: number | undefined;
  transactionSignal?: AbortSignal | undefined;
}): AbortSignal | undefined => {
  const timeout = options?.timeout ?? defaultTimeout;
  assertValidTimeout(timeout);
  const signal = combineSignals(options?.signal, transactionSignal);
  return timeout === undefined || timeout === Infinity
    ? signal
    : combineSignals(signal, AbortSignal.timeout(timeout));
};

/**
 * Time the wait for a connection, then the query, in the span of the query:
 * `acquireTimeMs` and `timeMs`.
 *
 * @example
 * ```typescript
 * const timer = createQueryTimer(span);
 * try {
 *   const connection = await pool.acquire(signal);
 *   timer.start();
 *   await connection.query(sql);
 *   timer.stop();
 * } catch (error) {
 *   timer.fail();
 * }
 * ```
 */
export const createQueryTimer = (
  span: Pick<QMetaSqlSpan, "timeMs" | "acquireTimeMs">
): {
  /** The query has its connection, and runs now. */
  start: () => void;
  /** It didn't run, and waits for a connection again until `start()`. */
  wait: () => void;
  stop: () => void;
  /** Without `start()`, it has only waited for a connection. */
  fail: () => void;
} => {
  const calledMs = Date.now();
  let startMs: number | undefined;
  let isEnded = false;
  const stop = () => {
    isEnded = true;
    span.timeMs = Date.now() - (startMs ?? calledMs);
  };
  return {
    start: () => {
      // aborted while it was waiting: it can still get the connection later
      if (!isEnded) {
        startMs = Date.now();
        span.acquireTimeMs = startMs - calledMs;
      }
    },
    wait: () => {
      startMs = undefined;
    },
    stop,
    fail: () => {
      if (startMs === undefined) {
        isEnded = true;
        span.acquireTimeMs = Date.now() - calledMs;
      } else {
        stop();
      }
    },
  };
};

/**
 * Create the failed result of `query()`: "ABORTED" with the abort reason as
 * cause when `signal` is aborted (whatever the driver threw, ie: an
 * interrupt), "QUERY_FAILED" with the driver error as cause otherwise, or
 * "QUERY_CONFLICT" when `isConflict` is set: a conflict with a concurrent write,
 * outside of a transaction only (running the query again must be enough).
 *
 * @example
 * ```typescript
 * } catch (error) {
 *   return createQueryFailure({
 *     error,
 *     message: getErrorMessage(error),
 *     signal,
 *     meta: new QMeta({ name, spans: span }),
 *   });
 * }
 * ```
 */
export const createQueryFailure = ({
  error,
  message,
  signal,
  meta,
  isConflict = false,
}: {
  error: unknown;
  message: string;
  signal: AbortSignal | undefined;
  meta: QMeta;
  isConflict?: boolean;
}): QResult<never, QueryQError> => {
  if (signal?.aborted === true) {
    const reason: unknown = signal.reason;
    return createQResultError(
      { message, code: "ABORTED", cause: reason },
      meta
    );
  }
  return createQResultError(
    {
      message,
      code: isConflict ? "QUERY_CONFLICT" : "QUERY_FAILED",
      cause: error,
    },
    meta
  );
};

/**
 * Create the error a `stream()` throws when it fails: a `QErrors.Aborted`
 * (abort reason as cause) when `signal` is aborted, a `QErrors.QueryFailed`
 * (driver error as cause) otherwise, or a `QErrors.QueryConflict` when
 * `isConflict` is set (see `createQueryFailure()`).
 *
 * @example
 * ```typescript
 * } catch (error) {
 *   throw createStreamError(error, getErrorMessage(error), signal);
 * }
 * ```
 */
export const createStreamError = (
  error: unknown,
  message: string,
  signal: AbortSignal | undefined,
  isConflict = false
): QAbortedError | QQueryConflictError | QQueryFailedError => {
  if (signal?.aborted === true) {
    return new QAbortedError(message, { cause: signal.reason });
  }
  return isConflict
    ? new QQueryConflictError(message, { cause: error })
    : new QQueryFailedError(message, { cause: error });
};

let savepointCounter = 0;

/**
 * Create the SQL name of a savepoint, unique in the process.
 */
export const createSavepointName = (): string => {
  savepointCounter++;
  return `flowblade_sp_${savepointCounter}`;
};

const postgresCodes = new Set(["40001", "40P01"]);
const mssqlNumbers = new Set([1205, 3960]);
const mysqlErrnos = new Set([1213]);

/**
 * Whether a driver error is a conflict with a concurrent transaction
 * (serialization failure, deadlock), to retry: recognizes the Postgres
 * (`code` "40001" and "40P01", pg and postgres.js, or `errno`, Bun.sql), SQL
 * Server (tedious `number` 1205 and 3960), MySQL (mysql2 `errno` 1213) and
 * SQLSTATE "40001" errors. Default `isConflictError` of the Kysely and Knex datasources.
 *
 * @example
 * ```typescript
 * isDriverTransactionConflict(Object.assign(new Error("x"), { code: "40001" })); // true
 * ```
 */
export const isDriverTransactionConflict = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const { code, sqlState, number, errno } = error as Record<string, unknown>;
  return (
    (typeof code === "string" && postgresCodes.has(code)) ||
    sqlState === "40001" ||
    (typeof number === "number" && mssqlNumbers.has(number)) ||
    (typeof errno === "number" && mysqlErrnos.has(errno)) ||
    // Bun.sql: its `code` is "ERR_POSTGRES_SERVER_ERROR"
    (typeof errno === "string" && postgresCodes.has(errno))
  );
};

export type SpanLogMethod = "query" | "queryOne" | "stream";

export type SpanLogger = {
  /**
   * Log properties of a query: its name, source, method and span (sql,
   * params unless `logParams` is false, affected rows, time). Without span
   * (ie: it failed before being compiled), only the name, source and method.
   */
  props: (
    queryName: string,
    span: QMetaSqlSpan | undefined,
    method: SpanLogMethod
  ) => Record<string, unknown>;
  /**
   * Log the `queryOne()` row count when it isn't one: more than one row as
   * a warning (missing condition or broken data integrity), no row at debug
   * level as it's often an expected outcome (ie: not found).
   */
  logRowCount: (meta: QMeta, rowCount: number) => void;
};

/**
 * Create the logging helpers shared by the datasources: the properties of
 * the query logs, and the `queryOne()` row count log.
 *
 * @example
 * ```typescript
 * const spanLogger = createSpanLogger({
 *   logger,
 *   source: "kysely",
 *   logParams: true,
 * });
 * logger.debug('Executing query "{queryName}"', spanLogger.props(name, span, "query"));
 * ```
 */
export const createSpanLogger = ({
  logger,
  source,
  logParams,
}: {
  logger: TransactionLogger;
  /**
   * The datasource, ie: "kysely".
   */
  source: string;
  /**
   * Whether the params are part of the log properties.
   */
  logParams: boolean;
}): SpanLogger => {
  const props: SpanLogger["props"] = (queryName, span, method) =>
    span === undefined
      ? { queryName, source, method }
      : {
          queryName,
          source,
          method,
          type: span.type,
          sql: span.sql,
          ...(logParams ? { params: span.params } : {}),
          affectedRows: span.affectedRows,
          timeMs: span.timeMs,
          ...(span.acquireTimeMs === undefined
            ? {}
            : { acquireTimeMs: span.acquireTimeMs }),
        };
  return {
    props,
    logRowCount: (meta, rowCount) => {
      const [span] = meta.getSpansByType("sql");
      if (rowCount === 1 || span === undefined) {
        return;
      }
      const properties = {
        ...props(meta.name ?? "anonymous", span, "queryOne"),
        rowCount,
      };
      if (rowCount > 1) {
        logger.warn(
          'Query "{queryName}" expected one row, received {rowCount}',
          properties
        );
      } else {
        logger.debug('Query "{queryName}" returned no row', properties);
      }
    },
  };
};

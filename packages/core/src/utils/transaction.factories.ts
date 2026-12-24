import type { RetryableQueryOptions } from "../datasource/retry.interface";
import type {
  SavepointOptions,
  TransactionOptions,
} from "../datasource/transaction.interface";
import { QAbortedError } from "../errors/q-aborted-error";
import { QDomainRollbackError } from "../errors/q-domain-rollback-error";
import { QRolledBackError } from "../errors/q-rolled-back-error";
import { QTransactionConflictError } from "../errors/q-transaction-conflict-error";
import { QTransactionDomainRollbackError } from "../errors/q-transaction-domain-rollback-error";
import { QTransactionFailedError } from "../errors/q-transaction-failed-error";
import {
  QMeta,
  type QMetaSavepointSpan,
  type QMetaSpan,
  type QMetaTransactionSpan,
} from "../meta/q-meta";
import { QResult } from "../query-result/q-result";
import type {
  AsyncQResult,
  QError,
  QueryQError,
  TransactionQError,
} from "../query-result/types";
import { getErrorMessage as defaultGetErrorMessage } from "./datasource.helpers";
import { findInCauses } from "./find-in-causes";
import {
  type ReleaseLock,
  type SavepointHold,
  SavepointLock,
} from "./savepoint-lock";
import { settleAfterAbort } from "./settle-after-abort";
import { isEndedOnPurpose, resolveRetry, runWithRetry } from "./with-db-retry";

const withTransactionErrorMessage = <TError extends Error>(
  error: TError,
  message: string
): TError => {
  error.message = message;
  return error;
};

/**
 * Received by `begin`, for the transaction datasource to report its queries.
 */
export type TransactionBeginContext = {
  /**
   * Report the span of a query run in the transaction (succeeded or failed),
   * added to the result meta.
   */
  addSpan: (span: QMetaSpan) => void;
  /**
   * Report a failed query (the driver error), even when the callback handles
   * it: the transaction is then rolled back rather than committed. Most
   * databases abort the transaction on error (ie: Postgres, DuckDB), and
   * silently roll back on commit.
   */
  onQueryFailed: (error: unknown) => void;
  /**
   * Throw when the callback has returned (or thrown): call it before each
   * query of the transaction datasource, a query run after (ie: a transaction
   * datasource kept for later, a query not awaited) would otherwise run
   * outside of the transaction, or in another one.
   */
  assertActive: () => void;
  /**
   * Track a query of the transaction datasource (its promise, settled when
   * the query ends): the transaction waits for the tracked queries before
   * it ends, a query not awaited by the callback (a bug) then still runs in
   * the transaction rather than racing the commit.
   */
  trackQuery: <T>(query: Promise<T>) => Promise<T>;
  /**
   * Wait for the end of the open savepoint, to call before running a query:
   * undoing the savepoint would undo the query too. Call the returned function
   * once the query has ended, a new savepoint waits for it.
   *
   * It rejects when `signal` aborts, and in the callback of the open savepoint,
   * which would wait for itself.
   */
  acquireTurn: (signal?: AbortSignal) => Promise<ReleaseLock>;
  /**
   * What `runSavepoint()` needs from the transaction (or the savepoint) around.
   *
   * @internal
   */
  readonly savepoints: SavepointScope;
  /**
   * Wait for the connection of the transaction: this time is reported as
   * `acquireTimeMs`, rather than in the `timeMs` of the transaction.
   */
  timeAcquire: <T>(acquire: () => Promise<T>) => Promise<T>;
  /**
   * The transaction `onFailedQuery` option, applied to its savepoints too.
   */
  readonly onFailedQuery: "rollback" | "commit";
  /**
   * Whether an error (or a cause) is a conflict with a concurrent transaction.
   */
  readonly isConflict: (error: unknown) => boolean;
};

/**
 * How a transaction (or a savepoint) handles its open savepoints.
 */
type SavepointScope = {
  /**
   * Track a savepoint: its end is waited for before the commit, even when the
   * callback doesn't await it (a bug). The commit would otherwise keep what the
   * savepoint is about to undo.
   */
  track: <T>(savepoint: Promise<T>) => Promise<T>;
  /**
   * Like `assertActive`, for what an open savepoint runs: it only throws once
   * the savepoints aren't waited for anymore, as what they did is undone.
   */
  assertOpen: () => void;
  /** Resolves when `assertOpen()` starts to throw. */
  readonly closed: Promise<void>;
  /** Wait for the queries and the other savepoint, to be the only one to run. */
  hold: (signal?: AbortSignal) => Promise<SavepointHold>;
};

/**
 * Minimal logger used by `runTransaction()`, ie: a logtape `Logger`.
 */
export type TransactionLogger = {
  debug: (message: string, properties?: Record<string, unknown>) => void;
  info: (message: string, properties?: Record<string, unknown>) => void;
  warn: (message: string, properties?: Record<string, unknown>) => void;
  error: (message: string, properties?: Record<string, unknown>) => void;
};

/**
 * Message of the error thrown by `assertActive()`.
 */
const transactionEndedMessage =
  "The transaction has ended, run its queries in the callback and await them";

export type RunTransactionParams<in out TTx, out TData> = {
  /**
   * Begin the transaction and return what the callback and `commit` /
   * `rollback` receive (ie: the transaction datasource), which reports its
   * queries through the `context`. Called again for each retry.
   */
  begin: (context: TransactionBeginContext) => Promise<TTx>;
  commit: (tx: TTx) => Promise<void>;
  /**
   * Roll back the transaction, also called after a failed commit to release
   * the transaction resources (its error is then ignored).
   */
  rollback: (tx: TTx) => Promise<void>;
  /**
   * The user callback, run between `begin` and `commit`.
   */
  fn: (tx: TTx) => Promise<TData>;
  options?: TransactionOptions | undefined;
  /**
   * Datasource default retry options (ie: `defaultOptions.transaction.retry`),
   * the `options.retry` fields win.
   */
  defaultRetry?: RetryableQueryOptions["retry"];
  /**
   * Message of the driver errors, defaults to the error message.
   */
  getErrorMessage?: (error: unknown) => string;
  /**
   * Whether a driver error is a conflict with a concurrent transaction
   * (ie: Postgres serialization failure "40001"), reported as a
   * "TRANSACTION_CONFLICT" error that can be retried. The error causes are
   * checked too (ie: the driver error of a `QErrors.QueryFailed`).
   */
  isConflictError?: (error: unknown) => boolean;
  /**
   * Called before a retry.
   */
  onRetry?: (info: { retry: number; delayMs: number; error: QError }) => void;
  /**
   * Log the transaction: its beginning (debug), retries (warn) and result
   * (info when committed, warn when rolled back or conflicting, error when
   * failed). The log properties hold `source` (ie: "kysely").
   */
  log?: { logger: TransactionLogger; source: string };
};

/**
 * A function telling whether an error (or one of its causes) is a conflict
 * with a concurrent transaction, always false without `isConflictError`.
 */
const createConflictMatcher =
  (
    isConflictError: ((error: unknown) => boolean) | undefined
  ): ((error: unknown) => boolean) =>
  (error) =>
    isConflictError !== undefined &&
    findInCauses(error, isConflictError) !== undefined;

/**
 * The `shouldRetry` option, or the conflicts of the datasource by default. When
 * it throws, the error isn't retried.
 */
const createShouldRetry =
  (
    shouldRetry: ((error: unknown) => boolean) | undefined,
    conflictCode: QError["code"],
    logger: TransactionLogger | undefined
  ) =>
  (
    error: unknown,
    result: { error?: { code: QError["code"] } | undefined } | undefined
  ): boolean => {
    if (shouldRetry === undefined) {
      return result?.error?.code === conflictCode;
    }
    try {
      return shouldRetry(error);
    } catch (predicateError) {
      logger?.warn(
        "retry.shouldRetry failed, the error isn't retried: {errorMessage}",
        { errorMessage: defaultGetErrorMessage(predicateError) }
      );
      return false;
    }
  };

const abortedError = (message: string, cause: unknown): QAbortedError =>
  withTransactionErrorMessage(new QAbortedError(message, { cause }), message);

const conflictError = (
  message: string,
  cause: unknown
): QTransactionConflictError =>
  withTransactionErrorMessage(
    new QTransactionConflictError(message, { cause }),
    message
  );

const failedError = (
  message: string,
  cause?: unknown
): QTransactionFailedError =>
  withTransactionErrorMessage(
    new QTransactionFailedError(message, { cause }),
    message
  );

const rolledBackError = (message: string, cause: unknown): QRolledBackError =>
  withTransactionErrorMessage(
    new QRolledBackError(message, { cause }),
    message
  );

/** Keep the work in `pending` until it ends. */
const trackIn = <T>(
  pending: Set<Promise<unknown>>,
  work: Promise<T>
): Promise<T> => {
  pending.add(work);
  const untrack = async () => {
    await Promise.allSettled([work]);
    pending.delete(work);
  };
  void untrack();
  return work;
};

/** Wait for the works, and for the ones they start meanwhile. */
const settleAll = async (pending: Set<Promise<unknown>>): Promise<void> => {
  while (pending.size > 0) {
    // oxlint-disable-next-line no-await-in-loop -- until all settled
    await Promise.allSettled(pending);
  }
};

/**
 * Bookkeeping shared by a transaction attempt and a savepoint: the spans
 * and time spent, the failed query that prevents the commit, and the queries
 * and savepoints still running that the end of the transaction (or savepoint)
 * waits for.
 */
const createQueryTracker = (isConflict: (error: unknown) => boolean) => {
  const spans: QMetaSpan[] = [];
  let timeMs = 0;
  let acquireTimeMs: number | undefined;
  /** Still waiting for the connection, since then. */
  let acquireStart: number | undefined;
  let queryError: { error: unknown } | undefined;
  /** The callback has ended: nothing new, except in the open savepoints. */
  let ended = false;
  /** Nothing new, in the open savepoints either. */
  let closed = false;
  const pendingQueries = new Set<Promise<unknown>>();
  const openSavepoints = new Set<Promise<unknown>>();
  const lock = new SavepointLock();
  let onClosed: (() => void) | undefined;
  // not Promise.withResolvers(): not supported by the targeted browsers
  // oxlint-disable-next-line promise/avoid-new -- resolved by close()
  const closedPromise = new Promise<void>((resolve) => {
    onClosed = resolve;
  });

  const close = (): void => {
    ended = true;
    closed = true;
    onClosed?.();
  };

  return {
    spans,
    getTimeMs: (): number => timeMs,
    getAcquireTimeMs: (): number | undefined => acquireTimeMs,
    timeAcquire: async <T>(acquire: () => Promise<T>): Promise<T> => {
      acquireStart = Date.now();
      try {
        return await acquire();
      } finally {
        // undefined once given up, see `timed()`
        if (acquireStart !== undefined) {
          acquireTimeMs = (acquireTimeMs ?? 0) + Date.now() - acquireStart;
          acquireStart = undefined;
        }
      }
    },
    /**
     * Add the time of an operation (begin, commit, rollback...) to the time spent.
     */
    timed: async <T>(operation: () => Promise<T>): Promise<T> => {
      const start = Date.now();
      const acquiredBefore = acquireTimeMs ?? 0;
      try {
        return await operation();
      } finally {
        const now = Date.now();
        if (acquireStart !== undefined) {
          // given up while waiting for the connection, ie: aborted
          acquireTimeMs = (acquireTimeMs ?? 0) + now - acquireStart;
          acquireStart = undefined;
        }
        timeMs += Math.max(
          0,
          now - start - ((acquireTimeMs ?? 0) - acquiredBefore)
        );
      }
    },
    /**
     * The query failure to report: the first one, a conflict (to retry)
     * wins over an earlier failure (ie: a query aborted before the driver
     * reported the deadlock).
     */
    getQueryError: (): { error: unknown } | undefined => queryError,
    recordQueryFailure: (error: unknown): void => {
      if (
        queryError === undefined ||
        (!isConflict(queryError.error) && isConflict(error))
      ) {
        queryError = { error };
      }
    },
    /**
     * Track a query: the end waits for it, even when not awaited.
     */
    track: <T>(query: Promise<T>): Promise<T> => trackIn(pendingQueries, query),
    acquireTurn: lock.acquireForQuery,
    savepoints: {
      track: <T>(savepoint: Promise<T>): Promise<T> =>
        trackIn(openSavepoints, savepoint),
      /**
       * @throws {Error} when the savepoints aren't waited for anymore
       */
      assertOpen: (): void => {
        if (closed) {
          throw new Error(transactionEndedMessage);
        }
      },
      closed: closedPromise,
      hold: lock.holdForSavepoint,
    } satisfies SavepointScope,
    /**
     * Reject the new queries, and wait for the savepoints not awaited by the
     * callback. They can still run their own queries, except after `settle()`.
     */
    settleSavepoints: async (): Promise<void> => {
      ended = true;
      await settleAll(openSavepoints);
    },
    /**
     * @throws {Error} when the transaction (or savepoint) has already ended
     */
    assertNotEnded: (): void => {
      if (ended) {
        throw new Error(transactionEndedMessage);
      }
    },
    /**
     * New queries are rejected, without waiting for the running ones.
     */
    markEnded: close,
    /**
     * Reject the new queries, the ones of the open savepoints too, and wait for
     * the running ones (not awaited by the callback): never end before them. The
     * open savepoints are undone, without waiting for their callback.
     */
    settle: async (): Promise<void> => {
      close();
      await settleAll(pendingQueries);
      await settleAll(openSavepoints);
    },
  };
};

/**
 * Resolve with the promise, or reject with the abort reason as soon as
 * aborted: the promise goes on, `onLate` receives its value when it resolves
 * after the abort.
 */
const raceAbort = async <T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  onLate: (value: T) => void
): Promise<T> => {
  if (signal === undefined) {
    return await promise;
  }
  // set when the abort wins the race: the promise value is then late
  const race: { lost: boolean; onAbort?: () => void } = { lost: false };
  // oxlint-disable-next-line promise/avoid-new -- rejects when aborted
  const abortion = new Promise<never>((_resolve, reject) => {
    race.onAbort = () => {
      race.lost = true;
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the abort reason, like signal.throwIfAborted()
      reject(signal.reason);
    };
    if (signal.aborted) {
      // ie: aborted by the begin synchronous part
      race.onAbort();
    } else {
      signal.addEventListener("abort", race.onAbort, { once: true });
    }
  });
  const settled = (async () => {
    const value = await promise;
    // only when nobody receives the value: never handled twice
    if (race.lost) {
      onLate(value);
    }
    return value;
  })();
  // rejected after the abort: nobody waits for it anymore
  settled.catch(() => undefined);
  try {
    return await Promise.race([settled, abortion]);
  } finally {
    if (race.onAbort !== undefined) {
      signal.removeEventListener("abort", race.onAbort);
    }
  }
};

/**
 * Log the result of a transaction, and return it.
 */
const logResult = <TData, TError extends QError>(
  result: QResult<TData, TError>,
  logger: TransactionLogger | undefined,
  logProps: Record<string, unknown>
): QResult<TData, TError> => {
  if (logger === undefined) {
    return result;
  }
  const { meta, error } = result;
  const [span] = meta.getSpansByType("transaction");
  const props = {
    ...logProps,
    status: span?.status,
    ...(span?.retries === undefined ? {} : { retries: span.retries }),
    queryCount: meta.getSpans().length - (span === undefined ? 0 : 1),
    timeMs: meta.getTotalTimeMs(),
  };
  if (error === undefined) {
    logger.info(
      'Transaction "{transactionName}" committed in {timeMs}ms, {queryCount} query(ies)',
      props
    );
    return result;
  }
  const errorProps = { ...props, errorMessage: error.message };
  if (error.code === "TRANSACTION_FAILED") {
    logger.error(
      'Transaction "{transactionName}" failed: {errorMessage}',
      errorProps
    );
  } else if (error.code === "TRANSACTION_CONFLICT") {
    logger.warn(
      'Transaction "{transactionName}" conflicts with a concurrent one: {errorMessage}',
      errorProps
    );
  } else {
    logger.warn(
      'Transaction "{transactionName}" rolled back: {errorMessage}',
      errorProps
    );
  }
  return result;
};

/**
 * Run one attempt of the transaction, see `runTransaction()`.
 */
const runAttempt = async <TTx, TData>(
  params: RunTransactionParams<TTx, TData>,
  retries: number,
  /** The callback ended it, and the result is another error: never retried. */
  onEndedByCallback: () => void
): AsyncQResult<TData, TransactionQError> => {
  const {
    begin,
    commit,
    rollback,
    fn,
    options = {},
    getErrorMessage = defaultGetErrorMessage,
    isConflictError,
  } = params;
  const {
    name = "anonymous",
    signal,
    isolationLevel,
    accessMode,
    onFailedQuery = "rollback",
  } = options;

  const isConflict = createConflictMatcher(isConflictError);
  const tracker = createQueryTracker(isConflict);
  const { timed } = tracker;

  const createMeta = (status: QMetaTransactionSpan["status"]): QMeta => {
    const span: QMetaTransactionSpan = {
      type: "transaction",
      status,
      timeMs: tracker.getTimeMs(),
    };
    const acquireTimeMs = tracker.getAcquireTimeMs();
    if (acquireTimeMs !== undefined) {
      span.acquireTimeMs = acquireTimeMs;
    }
    if (isolationLevel !== undefined) {
      span.isolationLevel = isolationLevel;
    }
    if (accessMode !== undefined) {
      span.accessMode = accessMode;
    }
    if (retries > 0) {
      span.retries = retries;
    }
    return new QMeta({ name, spans: [span, ...tracker.spans] });
  };

  const failure = (
    status: QMetaTransactionSpan["status"],
    error: TransactionQError
  ): QResult<TData, TransactionQError> =>
    new QResult<TData, TransactionQError>({ meta: createMeta(status), error });

  const aborted = (status: QMetaTransactionSpan["status"]) => {
    const message = getErrorMessage(signal?.reason);
    return failure(status, abortedError(message, signal?.reason));
  };

  /**
   * A "TRANSACTION_CONFLICT" failure when the error (or a cause) is a
   * conflict, with the message of the conflict error.
   */
  const conflict = (
    status: QMetaTransactionSpan["status"],
    error: unknown
  ): QResult<TData, TransactionQError> | undefined => {
    if (isConflictError === undefined) {
      return undefined;
    }
    const conflictFound = findInCauses(error, isConflictError);
    if (conflictFound === undefined) {
      return undefined;
    }
    return failure(
      status,
      conflictError(getErrorMessage(conflictFound), error)
    );
  };

  const transactionFailed = (error: unknown, message?: string) =>
    failure("failed", failedError(message ?? getErrorMessage(error), error));

  // a function: TS would keep the narrowing of a first `signal.aborted` check
  const isAborted = (): boolean => signal?.aborted === true;

  if (isAborted()) {
    return aborted("failed");
  }

  let tx: TTx;
  try {
    // don't wait for a connection or a lock once aborted: a transaction
    // begun after the abort is rolled back, the callback never runs
    const beginning = begin({
      addSpan: (span) => {
        tracker.spans.push(span);
      },
      onQueryFailed: tracker.recordQueryFailure,
      assertActive: tracker.assertNotEnded,
      onFailedQuery,
      isConflict,
      trackQuery: tracker.track,
      acquireTurn: tracker.acquireTurn,
      savepoints: tracker.savepoints,
      timeAcquire: tracker.timeAcquire,
    });
    tx = await timed(() =>
      raceAbort(beginning, signal, (lateTx) => {
        tracker.markEnded();
        rollback(lateTx).catch(() => undefined);
      })
    );
  } catch (error) {
    // ie: aborted while waiting for a connection or a lock
    return isAborted() ? aborted("failed") : transactionFailed(error);
  }
  if (isAborted()) {
    // aborted when begin resolved: never run the callback
    tracker.markEnded();
    await rollback(tx).catch(() => undefined);
    return aborted("rolled back");
  }

  /**
   * Roll back, return the failure when it fails.
   */
  const rollbackOrFail = async (
    error: unknown
  ): Promise<QResult<TData, TransactionQError> | undefined> => {
    try {
      await timed(() => rollback(tx));
      return undefined;
    } catch (rollbackError) {
      const message = `Rollback failed: ${getErrorMessage(rollbackError)}`;
      return transactionFailed(
        new AggregateError([rollbackError, error], message),
        message
      );
    }
  };

  let data: TData;
  try {
    try {
      const run = async () => {
        const value = await fn(tx);
        // when it throws, settle() undoes them
        await tracker.settleSavepoints();
        return value;
      };
      // an aborted callback might never end, nor the one of a savepoint: don't
      // hold the connection for it
      data = await settleAfterAbort(run(), signal);
    } finally {
      // queries not awaited by the callback: never end before them, new
      // queries are rejected (assertActive)
      await tracker.settle();
    }
    // Never commit an aborted transaction
    signal?.throwIfAborted();
  } catch (error) {
    const rollbackFailure = await rollbackOrFail(error);
    if (rollbackFailure !== undefined) {
      // the database rolls back on conflict (ie: SQL Server deadlock victim),
      // the rollback then fails: report the conflict
      const conflictResult = conflict("rolled back", error);
      if (
        isAborted() ||
        isEndedOnPurpose(error) ||
        tracker.getQueryError() === undefined
      ) {
        onEndedByCallback();
      }
      return conflictResult ?? rollbackFailure;
    }
    if (isAborted()) {
      return aborted("rolled back");
    }
    if (error instanceof QDomainRollbackError) {
      const message = getErrorMessage(error);
      const domainRollbackError = withTransactionErrorMessage(
        new QTransactionDomainRollbackError(error.reason, {
          details: error.details,
          cause: error,
        }),
        message
      );
      return (
        conflict("rolled back", error) ??
        failure("rolled back", domainRollbackError)
      );
    }
    return (
      conflict("rolled back", error) ??
      failure("rolled back", rolledBackError(getErrorMessage(error), error))
    );
  }

  // Never commit after a failed query, handled by the callback or not, unless
  // allowed by onFailedQuery (never for a conflict: rolled back by the database)
  const failedQuery = tracker.getQueryError();
  if (
    failedQuery !== undefined &&
    (onFailedQuery !== "commit" || isConflict(failedQuery.error))
  ) {
    const rollbackFailure = await rollbackOrFail(failedQuery.error);
    // the rollback waits for the queries still running: one of them may have
    // reported a conflict meanwhile
    const { error } = tracker.getQueryError() ?? failedQuery;
    const message = `A query failed in the transaction, it can't be committed: ${getErrorMessage(error)}`;
    return (
      // the database rolls back on conflict, the rollback might then fail
      conflict("rolled back", error) ??
      rollbackFailure ??
      failure("rolled back", failedError(message, error))
    );
  }

  try {
    await timed(() => commit(tx));
  } catch (error) {
    // Release the transaction: some drivers keep it open on a failed commit
    await timed(() => rollback(tx)).catch(() => undefined);
    return conflict("failed", error) ?? transactionFailed(error);
  }

  return new QResult<TData, TransactionQError>({
    meta: createMeta("committed"),
    data,
    shape: Array.isArray(data) ? "many" : "one",
  });
};

/**
 * Run a transaction and return its QResult, used to implement `transaction()`
 * (`TransactionalDatasourceInterface`): the datasource provides how to begin,
 * commit and roll back, `runTransaction` the flow and the result.
 *
 * - `begin` fails: a "TRANSACTION_FAILED" error with the driver error as cause
 *   ("ABORTED" when `signal` is aborted, ie: while waiting for a connection).
 * - `fn` throws: rolled back, a "ROLLED_BACK" error with the thrown value as
 *   cause, except `QErrors.DomainRollback` which is reported as
 *   "DOMAIN_ROLLBACK" with its reason and details.
 * - a query reported with `onQueryFailed`, but `fn` returns (ie: it handled
 *   the error): never committed, rolled back with a "TRANSACTION_FAILED"
 *   error with the first query error as cause (committed with
 *   `options.onFailedQuery: "commit"`, unless a conflict).
 * - `commit` fails: rolled back, a "TRANSACTION_FAILED" error with the
 *   driver error as cause.
 * - a conflict (`isConflictError` matches the error thrown by `fn`, the
 *   failed query or commit error, or one of their causes): a
 *   "TRANSACTION_CONFLICT" error, run again when `options.retry` allows it.
 * - `rollback` fails: a "TRANSACTION_FAILED" error with an `AggregateError`
 *   as cause (`errors`: the rollback error then the callback error), unless
 *   the callback error is a conflict (the database rolled back already, ie:
 *   SQL Server deadlock victim).
 * - `signal` aborted: never committed, an "ABORTED" error with the abort
 *   reason as cause.
 *
 * The result meta (named after `options.name`) holds a "transaction" span
 * followed by the spans reported with `addSpan` (of the last attempt).
 *
 * The transaction datasource must report its queries: call `assertActive`
 * before each query, `trackQuery` with each query, `addSpan` for each query
 * and `onQueryFailed` for each failed one.
 *
 * @example
 * ```typescript
 * transaction = <TData>(fn: (tx: MyTxDatasource) => Promise<TData>, options?: TransactionOptions) =>
 *   runTransaction({
 *     fn,
 *     options,
 *     begin: async (context) => {
 *       const conn = await this.driver.begin(options?.isolationLevel);
 *       // calls addSpan() and onQueryFailed() for its queries
 *       return new MyTxDatasource({ conn, context, signal: options?.signal });
 *     },
 *     commit: (tx) => tx.conn.commit(),
 *     rollback: (tx) => tx.conn.rollback(),
 *     isConflictError: (error) => (error as { code?: unknown }).code === "40001",
 *   });
 * ```
 */
export const runTransaction = async <TTx, TData>(
  params: RunTransactionParams<TTx, TData>
): AsyncQResult<TData, TransactionQError> => {
  const {
    options,
    defaultRetry,
    onRetry,
    log,
    getErrorMessage = defaultGetErrorMessage,
  } = params;
  const name = options?.name ?? "anonymous";
  const logProps = {
    transactionName: name,
    source: log?.source,
    method: "transaction",
    ...(options?.isolationLevel === undefined
      ? {}
      : { isolationLevel: options.isolationLevel }),
    ...(options?.accessMode === undefined
      ? {}
      : { accessMode: options.accessMode }),
  };
  log?.logger.debug('Beginning transaction "{transactionName}"', logProps);

  let result: QResult<TData, TransactionQError>;
  try {
    const resolved = resolveRetry(options?.retry, defaultRetry);
    const shouldRetry = createShouldRetry(
      resolved.shouldRetry,
      "TRANSACTION_CONFLICT",
      log?.logger
    );
    let isEndedByCallback = false;
    result = await runWithRetry({
      run: (retries) =>
        runAttempt(params, retries, () => {
          isEndedByCallback = true;
        }),
      retry: resolved,
      shouldRetry: (error, failed) =>
        !isEndedByCallback && shouldRetry(error, failed),
      signal: options?.signal,
      onRetry: ({ retry, delayMs }, failed) => {
        if (failed?.error === undefined) {
          return;
        }
        const { error } = failed;
        log?.logger.warn(
          'Transaction "{transactionName}" failed, retry {retry} in {delayMs}ms: {errorMessage}',
          { ...logProps, retry, delayMs, errorMessage: error.message }
        );
        onRetry?.({ retry, delayMs, error });
      },
    });
  } catch (error) {
    // an invalid `retry` option: never throws, like the other failures
    result = new QResult<TData, TransactionQError>({
      meta: new QMeta({ name }),
      error: failedError(getErrorMessage(error), error),
    });
  }
  return logResult(result, log?.logger, logProps);
};

/**
 * One attempt of a query run by `runQueryWithRetry()`.
 */
export type QueryAttempt = {
  /**
   * Number of retries: 0 for the first attempt. To set as the `retries` of the
   * sql span when it's a retry.
   */
  retries: number;
  /**
   * Give the log of a failure rather than logging it: it's only called when the
   * query isn't retried.
   */
  onFailure: (log: () => void) => void;
};

export type RunQueryWithRetryParams<TData> = {
  /**
   * Run the query once.
   */
  run: (attempt: QueryAttempt) => AsyncQResult<TData, QueryQError>;
  /**
   * The `retry` option of the query, its fields win over `defaultRetry`.
   */
  retry: RetryableQueryOptions["retry"];
  defaultRetry?: RetryableQueryOptions["retry"];
  /**
   * Whether running the query again can be enough, whatever `shouldRetry`
   * accepts: false when it was part of a transaction. Defaults to true.
   */
  canRetry?: (error: QueryQError) => boolean;
  /**
   * Ends the wait before a retry, `run` must use it as well: it then returns
   * the "ABORTED" result.
   */
  signal: AbortSignal | undefined;
  /**
   * Called before waiting for a retry.
   */
  onRetry?: (params: {
    retry: number;
    delayMs: number;
    error: QueryQError;
  }) => void;
  /**
   * Log the retries (warn).
   */
  log?: { logger: TransactionLogger; source: string; queryName: string };
};

/**
 * Run a query again while it fails with a "QUERY_CONFLICT" (or an error accepted
 * by `shouldRetry`), and return the result of the last attempt. Same options and
 * backoff as the transactions. Not for the queries of a transaction: the whole
 * transaction must run again.
 *
 * @throws {RangeError} when a retry option is invalid
 *
 * @example
 * ```typescript
 * return await runQueryWithRetry({
 *   run: ({ retries }) => this.runQuery(rawQuery, { ...options, signal }, retries),
 *   retry: options?.retry,
 *   defaultRetry: this.defaultOptions.query?.retry,
 *   signal,
 * });
 * ```
 */
export const runQueryWithRetry = async <TData>(
  params: RunQueryWithRetryParams<TData>
): AsyncQResult<TData, QueryQError> => {
  const { run, retry, defaultRetry, canRetry, signal, onRetry, log } = params;
  const resolved = resolveRetry(retry, defaultRetry);
  const shouldRetry = createShouldRetry(
    resolved.shouldRetry,
    "QUERY_CONFLICT",
    log?.logger
  );
  let logFailure: (() => void) | undefined;
  const result = await runWithRetry({
    run: async (retries) => {
      logFailure = undefined;
      return await run({
        retries,
        onFailure: (logAttempt) => {
          logFailure = logAttempt;
        },
      });
    },
    retry: resolved,
    shouldRetry: (error, failed) =>
      (failed?.error === undefined || canRetry?.(failed.error) !== false) &&
      shouldRetry(error, failed),
    signal,
    onRetry: ({ retry: retryNumber, delayMs }, failed) => {
      if (failed?.error === undefined) {
        return;
      }
      const { error } = failed;
      log?.logger.warn(
        'Query "{queryName}" failed, retry {retry} in {delayMs}ms: {errorMessage}',
        {
          queryName: log.queryName,
          source: log.source,
          method: "query",
          retry: retryNumber,
          delayMs,
          errorMessage: error.message,
        }
      );
      onRetry?.({ retry: retryNumber, delayMs, error });
    },
  });
  // not retried, or no attempt left
  logFailure?.();
  return result;
};

export type RunSavepointParams<in out TSp, out TData> = {
  /**
   * The context of the transaction (or of the enclosing savepoint).
   */
  context: TransactionBeginContext;
  /**
   * Create the savepoint and return what the callback, `rollback` and
   * `release` receive (ie: the savepoint datasource), which reports its
   * queries through the savepoint `context`.
   */
  begin: (context: TransactionBeginContext) => Promise<TSp>;
  /**
   * Roll back to the savepoint.
   */
  rollback: (sp: TSp) => Promise<void>;
  /**
   * Release the savepoint.
   */
  release: (sp: TSp) => Promise<void>;
  fn: (sp: TSp) => Promise<TData>;
  /**
   * Label of the savepoint, the default name of the result meta.
   */
  name: string;
  options?: SavepointOptions | undefined;
  /** The signal of the transaction: ends the wait for the open savepoint. */
  signal?: AbortSignal | undefined;
  /**
   * Message of the driver errors, defaults to the error message.
   */
  getErrorMessage?: (error: unknown) => string;
};

/**
 * Run a savepoint tracked by its transaction, see `runSavepoint()`.
 */
const runOpenSavepoint = async <TSp, TData>(
  params: Omit<RunSavepointParams<TSp, TData>, "signal"> & {
    hold: () => Promise<SavepointHold>;
  }
): AsyncQResult<TData> => {
  const {
    context: parent,
    begin,
    rollback,
    release,
    fn,
    getErrorMessage = defaultGetErrorMessage,
    hold,
  } = params;
  const name = params.options?.name ?? params.name;

  const tracker = createQueryTracker(parent.isConflict);
  const { timed } = tracker;

  const failure = (
    status: QMetaSavepointSpan["status"],
    error: QError
  ): QResult<TData, QError> => {
    const span: QMetaSavepointSpan = {
      type: "savepoint",
      name,
      status,
      timeMs: tracker.getTimeMs(),
    };
    // reported to the transaction too, after the savepoint queries
    parent.addSpan(span);
    return new QResult<TData, QError>({
      meta: new QMeta({ name, spans: [span, ...tracker.spans] }),
      error,
    });
  };

  /**
   * The savepoint statements can't fail without breaking the transaction.
   */
  const savepointFailed = (error: unknown, message?: string) => {
    parent.onQueryFailed(error);
    return failure(
      "failed",
      failedError(message ?? getErrorMessage(error), error)
    );
  };

  try {
    parent.assertActive();
  } catch (error) {
    return failure("failed", failedError(getErrorMessage(error), error));
  }

  let sp: TSp;
  let runCallback: SavepointHold["run"];
  try {
    ({ run: runCallback } = await hold());
    // the transaction can have ended meanwhile
    parent.savepoints.assertOpen();
    sp = await timed(() =>
      begin({
        addSpan: (span) => {
          tracker.spans.push(span);
          parent.addSpan(span);
        },
        onQueryFailed: (error) => {
          tracker.recordQueryFailure(error);
          // a conflict fails the whole transaction (to be retried)
          if (parent.isConflict(error)) {
            parent.onQueryFailed(error);
          }
        },
        /**
         * @throws {Error} when this transaction or its parent has already ended
         */
        assertActive: () => {
          parent.savepoints.assertOpen();
          tracker.assertNotEnded();
        },
        trackQuery: (query) => parent.trackQuery(tracker.track(query)),
        acquireTurn: tracker.acquireTurn,
        savepoints: tracker.savepoints,
        timeAcquire: tracker.timeAcquire,
        onFailedQuery: parent.onFailedQuery,
        isConflict: parent.isConflict,
      })
    );
  } catch (error) {
    return savepointFailed(error);
  }

  /**
   * Roll back to the savepoint, return the failure when it fails.
   */
  const rollbackOrFail = async (
    error: unknown
  ): Promise<QResult<TData, QError> | undefined> => {
    try {
      await timed(() => rollback(sp));
      return undefined;
    } catch (rollbackError) {
      const message = `Rollback to savepoint failed: ${getErrorMessage(rollbackError)}`;
      return savepointFailed(
        new AggregateError([rollbackError, error], message),
        message
      );
    }
  };

  const conflict = (error: unknown) => {
    if (!parent.isConflict(error)) {
      return undefined;
    }
    parent.onQueryFailed(error);
    return failure("rolled back", conflictError(getErrorMessage(error), error));
  };

  const run = async () => {
    const value = await runCallback(() => fn(sp));
    await tracker.settleSavepoints();
    return value;
  };
  /**
   * @throws {Error} when the parent is being undone: the callback might never end
   */
  const abandon = async (): Promise<never> => {
    await parent.savepoints.closed;
    throw new Error(transactionEndedMessage);
  };

  let data: TData;
  try {
    try {
      data = await Promise.race([run(), abandon()]);
    } finally {
      await tracker.settle();
    }
  } catch (error) {
    return (
      (await rollbackOrFail(error)) ??
      conflict(error) ??
      failure("rolled back", rolledBackError(getErrorMessage(error), error))
    );
  }

  const failedQuery = tracker.getQueryError();
  if (
    failedQuery !== undefined &&
    (parent.onFailedQuery !== "commit" || parent.isConflict(failedQuery.error))
  ) {
    const rollbackFailure = await rollbackOrFail(failedQuery.error);
    if (rollbackFailure !== undefined) {
      return rollbackFailure;
    }
    // the rollback waits for the queries still running: one of them may have
    // reported a conflict meanwhile
    const { error } = tracker.getQueryError() ?? failedQuery;
    const conflictFailure = conflict(error);
    if (conflictFailure !== undefined) {
      return conflictFailure;
    }
    const message = `A query failed in the savepoint, it was rolled back: ${getErrorMessage(error)}`;
    return failure("rolled back", failedError(message, error));
  }

  try {
    await timed(() => release(sp));
  } catch (error) {
    return savepointFailed(error);
  }

  const span: QMetaSavepointSpan = {
    type: "savepoint",
    name,
    status: "released",
    timeMs: tracker.getTimeMs(),
  };
  parent.addSpan(span);
  return new QResult<TData, TransactionQError>({
    meta: new QMeta({ name, spans: [span, ...tracker.spans] }),
    data,
    shape: Array.isArray(data) ? "many" : "one",
  });
};

/**
 * Run a savepoint, the only one to run in its transaction until its end.
 */
const runHeldSavepoint = async <TSp, TData>({
  signal,
  ...params
}: RunSavepointParams<TSp, TData>): AsyncQResult<TData> => {
  let held: SavepointHold | undefined;
  try {
    return await runOpenSavepoint({
      ...params,
      hold: async () => {
        held = await params.context.savepoints.hold(signal);
        return held;
      },
    });
  } finally {
    held?.release();
  }
};

/**
 * Run a savepoint of a transaction and return its QResult, used to implement
 * `tx.savepoint()` (`TransactionSavepointInterface`): the datasource provides
 * how to create, roll back to and release the savepoint, `runSavepoint` the
 * flow and the result.
 *
 * Like `runTransaction()`, with the transaction going on when the savepoint
 * is rolled back:
 * - `fn` throws: rolled back to the savepoint, a "ROLLED_BACK" error.
 * - a failed query (handled by `fn`): rolled back to the savepoint, a
 *   "TRANSACTION_FAILED" error (released with the transaction
 *   `onFailedQuery: "commit"` option).
 * - a conflict: rolled back, a "TRANSACTION_CONFLICT" error, and the
 *   transaction fails too (to be retried as a whole).
 * - `begin`, `rollback` or `release` fail: a "TRANSACTION_FAILED" error, and
 *   the transaction fails too (it can't be committed).
 *
 * The transaction (or the enclosing savepoint) waits for its end before the
 * commit, even when the callback doesn't await it. Its other queries and
 * savepoints wait for it too, see `acquireTurn()`: undoing it would undo them.
 *
 * The result meta holds a "savepoint" span followed by the spans of the
 * savepoint queries, the transaction meta gets them too.
 */
export const runSavepoint = async <TSp, TData>(
  params: RunSavepointParams<TSp, TData>
): AsyncQResult<TData> =>
  await params.context.savepoints.track(runHeldSavepoint(params));

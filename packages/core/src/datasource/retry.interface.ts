/**
 * How to retry a database operation: an exponential backoff with full jitter.
 */
export interface RetryOptions {
  /**
   * Maximum number of attempts, the first one included: a positive integer, 1
   * never retries.
   *
   * @default 4
   */
  maxAttempts?: number;
  /**
   * Maximum delay before the first retry in milliseconds, doubled for each
   * retry. The delay is random (full jitter), to spread the concurrent retries:
   * 0-250ms, 0-500ms then 0-1s by default. Raise it when
   * the transactions in conflict last longer. It can't be longer than
   * `maxDelayMs`.
   *
   * @default 250
   */
  baseDelayMs?: number;
  /**
   * Upper limit of the delay before a retry in milliseconds.
   *
   * @default 5000 (5 seconds)
   */
  maxDelayMs?: number;
  /**
   * Whether to retry after this error, the one `queryOrThrow()` or
   * `transactionOrThrow()` would throw: the driver error is its `cause`. It
   * replaces the default, which only retries the conflicts with a concurrent
   * write (deadlock, serialization failure): use `isTransientDbError()` to keep
   * them.
   *
   * Be careful with the lost connections: the write may have been committed, a
   * retry would then run it twice.
   *
   * An aborted call, or a transaction rolled back with `tx.rollback()` or a
   * `QErrors.DomainRollback`, is never retried.
   *
   * @example
   * ```typescript
   * import { isTransientDbError } from "@flowblade/core";
   *
   * // also when Postgres has too many connections: nothing has run
   * const shouldRetry = (error: unknown) =>
   *   isTransientDbError(error) ||
   *   (error as { cause?: { code?: string } }).cause?.code === "53300";
   * ```
   */
  shouldRetry?: (error: unknown) => boolean;
}

/**
 * The `retry` option of the datasources.
 */
export type DatasourceRetryOptions = RetryOptions & {
  /**
   * Retries after the first attempt.
   *
   * @deprecated Use `maxAttempts`, which counts the first attempt:
   * `maxRetries: 3` is `maxAttempts: 4`.
   */
  maxRetries?: number;
  /**
   * Delay before a retry in milliseconds, or a function of the retry number
   * (1 for the first retry).
   *
   * @deprecated Use `baseDelayMs` and `maxDelayMs`.
   */
  delayMs?: number | ((retry: number) => number);
};

/**
 * Option of the datasources able to retry a query.
 */
export type RetryableQueryOptions = {
  /**
   * Run the query again when it conflicts with a concurrent write
   * ("QUERY_CONFLICT": deadlock, serialization failure...), up to 4 attempts by
   * default, with an exponential backoff and jitter: 0-250ms, 0-500ms then
   * 0-1s. `true` enables it with the options of the datasource, or the default
   * ones.
   *
   * The connection is released during the wait. `signal` and `timeout` cover
   * all the attempts, `meta` is the one of the last attempt.
   *
   * Not used in a transaction, set the `retry` option of the transaction. For
   * one statement: the previous ones of a multi-statement query would run again.
   *
   * The fields win over the datasource `defaultOptions.query.retry`, no retry
   * without any of them. `false` never retries, even with a default.
   *
   * @example
   * ```typescript
   * await ds.query(updateStock, { retry: true });
   * await ds.query(updateStock, { retry: { maxAttempts: 3 } });
   * ```
   */
  retry?: boolean | DatasourceRetryOptions;
};

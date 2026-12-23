import type {
  DatasourceRetryOptions,
  RetryableQueryOptions,
  RetryOptions,
} from "../datasource/retry.interface";
import { QAbortedError } from "../errors/q-aborted-error";
import { QDomainRollbackError } from "../errors/q-domain-rollback-error";
import { qErrorToException } from "../errors/q-error-to-exception";
import { QRolledBackError } from "../errors/q-rolled-back-error";
import { QTransactionDomainRollbackError } from "../errors/q-transaction-domain-rollback-error";
import type { QMeta } from "../meta/q-meta";
import type { QResult } from "../query-result/q-result";
import type { QError } from "../query-result/types";
import { assertNumericDelay } from "./assert-numeric-delay";
import { isTransientDbError } from "./is-transient-db-error";

const DEFAULT_MAX_ATTEMPTS = 4;
const DEFAULT_BASE_DELAY_MS = 250;
const DEFAULT_MAX_DELAY_MS = 5000;

/** The `retry` option of a query or a transaction. */
type Retry = RetryableQueryOptions["retry"];

type ResolvedRetry = {
  maxAttempts: number;
  /** Delay before a retry, 1 for the first one. */
  getDelayMs: (retry: number) => number;
  shouldRetry: ((error: unknown) => boolean) | undefined;
};

/**
 * @throws {RangeError} when the value isn't an integer from `min`
 */
const assertInteger = (name: string, value: number, min: 0 | 1): void => {
  if (!Number.isInteger(value) || value < min) {
    throw new RangeError(
      `retry.${name} must be a ${min === 0 ? "non-negative" : "positive"} integer, got ${value}`
    );
  }
};

/* oxlint-disable typescript/no-deprecated -- maxRetries and delayMs are still supported */
const getMaxAttempts = (
  options: DatasourceRetryOptions | undefined
): number | undefined => {
  if (options?.maxAttempts !== undefined) {
    assertInteger("maxAttempts", options.maxAttempts, 1);
    return options.maxAttempts;
  }
  if (options?.maxRetries !== undefined) {
    assertInteger("maxRetries", options.maxRetries, 0);
    return options.maxRetries + 1;
  }
  return undefined;
};

/** The deprecated `delayMs`, unless the options have the ones replacing it. */
const getCustomDelay = (
  retry: DatasourceRetryOptions | undefined,
  defaultRetry: DatasourceRetryOptions | undefined
): DatasourceRetryOptions["delayMs"] => {
  for (const options of [retry, defaultRetry]) {
    if (
      options?.baseDelayMs !== undefined ||
      options?.maxDelayMs !== undefined
    ) {
      return undefined;
    }
    if (options?.delayMs !== undefined) {
      return options.delayMs;
    }
  }
  return undefined;
};

/** `true` has no field: the ones of the datasource are used, or the default. */
const toRetryOptions = (retry: Retry): DatasourceRetryOptions | undefined => {
  if (typeof retry === "boolean") {
    return retry ? {} : undefined;
  }
  return retry;
};

/**
 * The retry options, the fields given for the call win over the datasource
 * defaults. Without any of them, or with `false` for the call, there's a single
 * attempt.
 *
 * @throws {RangeError} when an option is invalid
 */
export const resolveRetry = (
  callRetry: Retry,
  datasourceRetry?: Retry
): ResolvedRetry => {
  if (callRetry === false) {
    return { maxAttempts: 1, getDelayMs: () => 0, shouldRetry: undefined };
  }
  const retry = toRetryOptions(callRetry);
  const defaultRetry = toRetryOptions(datasourceRetry);
  // the deprecated `delayMs` never enabled the retries by itself
  const isEnabled = [retry, defaultRetry].some(
    (options) =>
      options !== undefined &&
      (options.delayMs === undefined ||
        options.baseDelayMs !== undefined ||
        options.maxDelayMs !== undefined ||
        options.shouldRetry !== undefined)
  );
  const maxAttempts =
    getMaxAttempts(retry) ??
    getMaxAttempts(defaultRetry) ??
    (isEnabled ? DEFAULT_MAX_ATTEMPTS : 1);
  const baseDelayMs =
    retry?.baseDelayMs ?? defaultRetry?.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs =
    retry?.maxDelayMs ?? defaultRetry?.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  assertNumericDelay("retry.baseDelayMs", baseDelayMs, "non-negative finite");
  assertNumericDelay("retry.maxDelayMs", maxDelayMs, "non-negative finite");
  // A base delay above the limit set with it (or the default one) does nothing.
  // One set for the call and the other in the datasource can differ.
  const otherMaxMs =
    (retry?.maxDelayMs ?? defaultRetry?.maxDelayMs) === undefined
      ? DEFAULT_MAX_DELAY_MS
      : Infinity;
  for (const options of [retry, defaultRetry]) {
    const maxMs = options?.maxDelayMs ?? otherMaxMs;
    if ((options?.baseDelayMs ?? 0) > maxMs) {
      throw new RangeError(
        `retry.baseDelayMs can't be longer than maxDelayMs (${maxMs})`
      );
    }
  }
  const delayMs = getCustomDelay(retry, defaultRetry);
  return {
    maxAttempts,
    getDelayMs: (retryNumber) => {
      if (delayMs !== undefined) {
        return typeof delayMs === "number" ? delayMs : delayMs(retryNumber);
      }
      // full jitter: the concurrent retries don't conflict again
      const backoff = Math.min(
        maxDelayMs,
        baseDelayMs * 2 ** (retryNumber - 1)
      );
      return Math.floor(Math.random() * backoff);
    },
    shouldRetry: retry?.shouldRetry ?? defaultRetry?.shouldRetry,
  };
};
/* oxlint-enable typescript/no-deprecated */

/**
 * Check the default `retry` options of a datasource, to fail early in its
 * constructor.
 *
 * @throws {RangeError} when `query.retry` or `transaction.retry` is invalid
 *
 * @example
 * ```typescript
 * constructor(params: Params) {
 *   assertValidDefaultRetry(params.defaultOptions);
 * }
 * ```
 */
export const assertValidDefaultRetry = (
  defaultOptions:
    | { query?: { retry?: Retry }; transaction?: { retry?: Retry } }
    | undefined
): void => {
  resolveRetry(defaultOptions?.query?.retry);
  resolveRetry(defaultOptions?.transaction?.retry);
};

/**
 * Wait, rejects with the abort reason when aborted.
 */
const sleep = async (ms: number, signal?: AbortSignal): Promise<void> => {
  signal?.throwIfAborted();
  // not Promise.withResolvers(): not supported by the targeted browsers
  // oxlint-disable-next-line promise/avoid-new -- wraps setTimeout
  await new Promise<void>((resolve, reject) => {
    const pending: { timer?: ReturnType<typeof setTimeout> } = {};
    const onAbort = () => {
      clearTimeout(pending.timer);
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the abort reason, like signal.throwIfAborted()
      reject(signal?.reason);
    };
    pending.timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
};

type FailedQResult = { error: QError; meta: QMeta };

/**
 * Not an `instanceof`: the result can come from another copy of the package.
 */
const isFailedQResult = (value: unknown): value is FailedQResult => {
  const result = value as Partial<QResult<unknown, QError>> | null | undefined;
  return (
    typeof result === "object" &&
    result !== null &&
    typeof result.isError === "function" &&
    typeof result.meta === "object" &&
    result.isError()
  );
};

/** Ended on purpose: never retried. */
export const isEndedOnPurpose = (error: unknown): boolean =>
  error instanceof QAbortedError ||
  error instanceof QRolledBackError ||
  error instanceof QDomainRollbackError ||
  error instanceof QTransactionDomainRollbackError;

type Outcome<T> = { value: T } | { thrown: unknown };

const settle = async <T>(run: () => Promise<T>): Promise<Outcome<T>> => {
  try {
    return { value: await run() };
  } catch (error) {
    return { thrown: error };
  }
};

/**
 * The error of an attempt: thrown, or the one a failed QResult would throw.
 */
const getFailure = (
  outcome: Outcome<unknown>
): { error: unknown } | undefined => {
  if ("thrown" in outcome) {
    return { error: outcome.thrown };
  }
  const { value } = outcome;
  return isFailedQResult(value)
    ? { error: qErrorToException(value.error, value.meta) }
    : undefined;
};

/**
 * Run an operation until it succeeds, can't be retried or has no attempt left,
 * and return (or throw) the outcome of the last attempt.
 */
export const runWithRetry = async <T>(params: {
  /** Run one attempt, `retries` is 0 for the first one. */
  run: (retries: number) => Promise<T>;
  retry: ResolvedRetry;
  shouldRetry: (error: unknown, result: T | undefined) => boolean;
  /**
   * Ends the wait before a retry, `run` is then called a last time to report
   * the abort.
   */
  signal: AbortSignal | undefined;
  /** Called before waiting for a retry. */
  onRetry:
    | ((
        info: { retry: number; delayMs: number; error: unknown },
        result: T | undefined
      ) => void)
    | undefined;
}): Promise<T> => {
  const { run, shouldRetry, signal, onRetry } = params;
  const { maxAttempts, getDelayMs } = params.retry;
  for (let retry = 1; ; retry++) {
    // oxlint-disable-next-line no-await-in-loop -- attempts are sequential
    const outcome = await settle(() => run(retry - 1));
    const result = "thrown" in outcome ? undefined : outcome.value;
    const failure = retry < maxAttempts ? getFailure(outcome) : undefined;
    if (
      failure === undefined ||
      isEndedOnPurpose(failure.error) ||
      !shouldRetry(failure.error, result)
    ) {
      if ("thrown" in outcome) {
        throw outcome.thrown;
      }
      return outcome.value;
    }
    const delayMs = getDelayMs(retry);
    onRetry?.({ retry, delayMs, error: failure.error }, result);
    try {
      // oxlint-disable-next-line no-await-in-loop -- attempts are sequential
      await sleep(delayMs, signal);
    } catch {
      // aborted while waiting: reported by the next attempt
    }
  }
};

/**
 * Options of `withDbRetry()`.
 */
export type WithDbRetryOptions = RetryOptions & {
  /**
   * Stop retrying when aborted, even during the wait. The operation receives it,
   * to abort the attempt that is running.
   */
  signal?: AbortSignal;
  /**
   * Called before waiting for a retry (1 for the first one), ie: to log it.
   */
  onRetry?: (info: { retry: number; delayMs: number; error: unknown }) => void;
};

/**
 * Run a database operation again when it fails with a transient error, by
 * default a conflict with a concurrent write (deadlock, serialization failure),
 * with an exponential backoff and jitter.
 *
 * The operation can throw, or return a `QResult` like `ds.query()` and
 * `ds.transaction()`: the outcome of the last attempt is returned, or thrown.
 *
 * The datasources use it for their `retry` option, prefer the option for a
 * single query or transaction. Use the helper with a driver, or for a unit of
 * work that can run twice: what the operation has already committed isn't rolled
 * back before the next attempt. Several writes have to be in one transaction.
 * Never use it in a transaction: the whole transaction must run again.
 *
 * @throws {RangeError} when an option is invalid
 * @throws {unknown} the error thrown by the last attempt, or the abort reason
 *
 * @example
 * ```typescript
 * import { withDbRetry } from "@flowblade/core";
 *
 * const order = await withDbRetry(
 *   () => db.transaction().execute((trx) => createOrder(trx)),
 *   { maxAttempts: 5, baseDelayMs: 500 }
 * );
 *
 * // the function receives the signal
 * const products = await withDbRetry(
 *   ({ signal }) => sql`SELECT * FROM product`.execute(db, { signal }),
 *   { signal: AbortSignal.timeout(10_000) } // 10 seconds
 * );
 * ```
 */
export const withDbRetry = async <T>(
  operation: (params: { signal?: AbortSignal }) => Promise<T>,
  options: WithDbRetryOptions = {}
): Promise<T> => {
  const { signal, onRetry, ...retryOptions } = options;
  const retry = resolveRetry(retryOptions);
  const { shouldRetry = isTransientDbError } = retry;
  return await runWithRetry({
    run: async () => {
      signal?.throwIfAborted();
      return await operation(signal === undefined ? {} : { signal });
    },
    retry,
    shouldRetry: (error) => signal?.aborted !== true && shouldRetry(error),
    signal,
    onRetry,
  });
};

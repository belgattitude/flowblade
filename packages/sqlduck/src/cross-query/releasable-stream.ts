import { AsyncLocalStorage } from "node:async_hooks";

import { type QMetaSpan, QErrors } from "@flowblade/core";

import { getErrorMessage } from "../utils/get-error-message.ts";

// Longer delays overflow setTimeout, which then fires immediately
const MAX_TIMER_MS = 2_147_483_647;

const createAbortedError = (reason: unknown) =>
  new QErrors.Aborted(getErrorMessage(reason), { cause: reason });

type Params<TRow> = {
  /** Read the rows, until `signal` aborts: also when left unread. */
  createRows: (signal: AbortSignal) => AsyncIterableIterator<TRow>;
  /**
   * Maximum time in milliseconds the consumer can take between two reads.
   * `Infinity` disables the timeout.
   */
  idleTimeoutMs: number;
  signal: AbortSignal;
  /**
   * Release what the rows are read from, called once the rows are closed. It must
   * not wait long when `isAborted` (or left unread).
   */
  release: (isAborted: boolean) => Promise<QMetaSpan>;
  /** The consumer took too long, the stream is being closed. */
  onIdleTimeout: () => void;
};

/**
 * Stream rows whose resources are released even when the consumer stops
 * reading without ending the iteration.
 *
 * A generator paused at its `yield` can't run its own cleanup: an abort or a
 * timeout would only be seen at the next read, which may never come. Here
 * they close the rows from the outside, the next read then throws a
 * `QErrors.Aborted`.
 *
 * `close()` does the same, and can be called more than once. It runs in the
 * async context the stream was created in: in a transaction, waiting for the
 * connection from another context would never end.
 */
export const createReleasableStream = <TRow>({
  createRows,
  idleTimeoutMs,
  signal,
  release,
  onIdleTimeout,
}: Params<TRow>): {
  iterate: () => AsyncGenerator<TRow, void, undefined>;
  close: () => Promise<QMetaSpan>;
} => {
  /** Set while the consumer has the row. */
  let pausedSince: number | undefined;
  let failure: Error | undefined;
  let closing: Promise<QMetaSpan> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  // Removes the abort listener once closed
  const listeners = new AbortController();
  const unread = new AbortController();
  const rows = createRows(AbortSignal.any([signal, unread.signal]));

  const runInContext = AsyncLocalStorage.snapshot();

  const close = async (): Promise<QMetaSpan> => {
    closing ??= runInContext(async () => {
      clearTimeout(idleTimer);
      listeners.abort();
      try {
        if (failure !== undefined || signal.aborted) {
          // Throws the abort reason: `return()` would end the query without an
          // error, and its transaction could be committed
          await rows.next();
        }
        await rows.return?.();
      } catch {
        // already reported to the consumer, the resources must be released
      }
      return await release(failure !== undefined || signal.aborted);
    });
    return await closing;
  };

  /** @throws {QErrors.Aborted} If aborted. */
  const assertNotAborted = (): void => {
    if (signal.aborted) {
      throw createAbortedError(signal.reason);
    }
  };

  /**
   * Give the error of `throw()` to the rows, like `yield*`: their query has to
   * fail, or its transaction could be committed.
   */
  const injectError = async (error: unknown): Promise<IteratorResult<TRow>> => {
    if (rows.throw === undefined) {
      throw error;
    }
    return await rows.throw(error);
  };

  /**
   * Never returns a row, nor the end of the stream, after an abort: the rows
   * would look complete.
   * @throws {QErrors.Aborted} If aborted meanwhile.
   */
  const readNext = async (injected?: {
    error: unknown;
  }): Promise<IteratorResult<TRow>> => {
    const next = await (injected === undefined
      ? rows.next()
      : injectError(injected.error));
    assertNotAborted();
    return next;
  };

  const closePaused = (reason: unknown): void => {
    // while a row is being read, it's seen at the end of the read
    if (pausedSince === undefined || closing !== undefined) {
      return;
    }
    failure = createAbortedError(reason);
    unread.abort(reason);
    void close().catch(() => undefined);
  };

  const checkIdleIn = (delayMs: number): void => {
    idleTimer = setTimeout(
      () => {
        const remainingMs =
          pausedSince === undefined
            ? idleTimeoutMs
            : idleTimeoutMs - (performance.now() - pausedSince);
        if (remainingMs > 0) {
          checkIdleIn(remainingMs);
          return;
        }
        onIdleTimeout();
        closePaused(
          new DOMException(
            `Stream left unread for ${idleTimeoutMs}ms`,
            "TimeoutError"
          )
        );
      },
      Math.min(Math.ceil(delayMs), MAX_TIMER_MS)
    );
    // Never keeps the process alive (timers are numbers in some runtimes)
    (idleTimer as { unref?: () => void }).unref?.();
  };

  /**
   * @yields Each row.
   * @throws {QErrors.Aborted} If aborted or left unread while paused.
   */
  async function* iterate(): AsyncGenerator<TRow, void, undefined> {
    signal.addEventListener(
      "abort",
      () => {
        closePaused(signal.reason);
      },
      { once: true, signal: listeners.signal }
    );
    if (Number.isFinite(idleTimeoutMs)) {
      // One timer for the whole stream: a timer per row would be costly
      checkIdleIn(idleTimeoutMs);
    }
    try {
      let next = await readNext();
      while (next.done !== true) {
        pausedSince = performance.now();
        // Since the check of readNext(): not seen by the listener, not paused yet
        assertNotAborted();
        let injected: { error: unknown } | undefined;
        try {
          yield next.value;
        } catch (error) {
          injected = { error };
        }
        pausedSince = undefined;
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- set while paused
        if (failure !== undefined) {
          throw failure;
        }
        next = await readNext(injected);
      }
    } finally {
      await close();
    }
  }

  return { iterate, close };
};

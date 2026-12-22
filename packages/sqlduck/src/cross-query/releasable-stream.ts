import { type QMetaSpan, QErrors } from "@flowblade/core";

import { getErrorMessage } from "../utils/get-error-message.ts";

// Longer delays overflow setTimeout, which then fires immediately
const MAX_TIMER_MS = 2_147_483_647;

type Params<TRow> = {
  rows: AsyncIterableIterator<TRow>;
  /**
   * Maximum time in milliseconds the consumer can take between two reads.
   * `Infinity` disables the timeout.
   */
  idleTimeoutMs: number;
  signal: AbortSignal;
  /** Release what the rows are read from, called once `rows` is closed. */
  release: () => Promise<QMetaSpan>;
  /** The consumer took too long, the stream is being closed. */
  onIdleTimeout: () => void;
};

/**
 * Stream rows whose resources are released even when the consumer stops
 * reading without ending the iteration.
 *
 * A generator paused at its `yield` can't run its own cleanup: an abort or a
 * timeout would only be seen at the next read, which may never come. Here
 * they close `rows` from the outside, the next read then throws a
 * `QErrors.Aborted`.
 *
 * `close()` does the same, and can be called more than once.
 */
export const createReleasableStream = <TRow>({
  rows,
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

  const close = async (): Promise<QMetaSpan> => {
    closing ??= (async () => {
      clearTimeout(idleTimer);
      listeners.abort();
      try {
        await rows.return?.();
      } catch {
        // already reported to the consumer, the resources must be released
      }
      return await release();
    })();
    return await closing;
  };

  const closePaused = (reason: unknown): void => {
    // while a row is being read, the abort makes the read itself fail
    if (pausedSince === undefined || closing !== undefined) {
      return;
    }
    failure = new QErrors.Aborted(getErrorMessage(reason), { cause: reason });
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
      let next = await rows.next();
      while (next.done !== true) {
        pausedSince = performance.now();
        yield next.value;
        pausedSince = undefined;
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- set while paused
        if (failure !== undefined) {
          throw failure;
        }
        next = await rows.next();
      }
    } finally {
      await close();
    }
  }

  return { iterate, close };
};

/** Time for an aborted work to end by itself. */
const ABORT_SETTLE_MS = 1000;

/**
 * Wait for a work that might ignore its `signal`: not for longer than
 * `settleMs` once aborted, it might never end. It then goes on in the
 * background, its result or error is ignored.
 *
 * @throws {unknown} the error of the work, or the abort reason when it doesn't end in time
 */
export const settleAfterAbort = async <T>(
  work: Promise<T>,
  signal: AbortSignal | undefined,
  settleMs: number = ABORT_SETTLE_MS
): Promise<T> => {
  if (signal === undefined) {
    return await work;
  }
  const { promise: elapsed, reject } = Promise.withResolvers<never>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onAbort = () => {
    timer = setTimeout(() => {
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the abort reason, like signal.throwIfAborted()
      reject(signal.reason);
    }, settleMs);
  };
  if (signal.aborted) {
    onAbort();
  } else {
    signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    return await Promise.race([work, elapsed]);
  } finally {
    signal.removeEventListener("abort", onAbort);
    clearTimeout(timer);
  }
};

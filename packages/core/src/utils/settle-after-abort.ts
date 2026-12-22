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
  const pending: {
    timer?: ReturnType<typeof setTimeout>;
    onAbort?: () => void;
  } = {};
  // not Promise.withResolvers(): not supported by the targeted browsers
  // oxlint-disable-next-line promise/avoid-new -- wraps setTimeout
  const elapsed = new Promise<never>((_resolve, reject) => {
    const onAbort = () => {
      pending.timer = setTimeout(() => {
        // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the abort reason, like signal.throwIfAborted()
        reject(signal.reason);
      }, settleMs);
    };
    if (signal.aborted) {
      onAbort();
    } else {
      pending.onAbort = onAbort;
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
  try {
    return await Promise.race([work, elapsed]);
  } finally {
    if (pending.onAbort !== undefined) {
      signal.removeEventListener("abort", pending.onAbort);
    }
    clearTimeout(pending.timer);
  }
};

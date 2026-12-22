/**
 * Wait for a promise, but not once `signal` aborts: what it does goes on in
 * the background, its result or error is ignored.
 *
 * @throws {unknown} the abort reason, or the error of the promise
 */
export const raceAbort = async <T>(
  promise: Promise<T>,
  signal: AbortSignal
): Promise<T> => {
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  const onAbort = () => {
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the abort reason, like signal.throwIfAborted()
    reject(signal.reason);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    if (signal.aborted) {
      onAbort();
    }
    return await Promise.race([aborted, promise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
};

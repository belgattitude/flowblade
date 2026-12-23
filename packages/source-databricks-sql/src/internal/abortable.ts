/**
 * Stop waiting for a promise when `signal` aborts: the driver has no
 * cancellation of its calls, and might never answer.
 *
 * @throws {unknown} the error of the promise, or the abort reason
 *
 * @internal
 */
export const raceAbort = async <T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined
): Promise<T> => {
  if (signal === undefined) {
    return await promise;
  }
  const aborted = Promise.withResolvers<never>();
  const onAbort = () => {
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the abort reason, like signal.throwIfAborted()
    aborted.reject(signal.reason);
  };
  if (signal.aborted) {
    onAbort();
  }
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([aborted.promise, promise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
};

/**
 * Iterate until `signal` aborts, without waiting for the pending read.
 *
 * @yields Each item
 * @throws {unknown} the error of the iterator, or the abort reason
 *
 * @internal
 */
export async function* iterateUntilAborted<T>(
  items: AsyncIterable<T>,
  signal: AbortSignal | undefined
): AsyncGenerator<T, void, undefined> {
  const iterator = items[Symbol.asyncIterator]();
  let reading = false;
  try {
    for (;;) {
      reading = true;
      // oxlint-disable-next-line no-await-in-loop -- read in order
      const next = await raceAbort(iterator.next(), signal);
      reading = false;
      if (next.done === true) {
        return;
      }
      yield next.value;
    }
  } finally {
    const closed = iterator.return?.();
    if (reading) {
      // would wait for the read, which might never end
      void closed?.catch(() => undefined);
    } else {
      await closed;
    }
  }
}

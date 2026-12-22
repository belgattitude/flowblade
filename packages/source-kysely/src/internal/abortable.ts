/**
 * Stop waiting for a promise when `signal` aborts.
 *
 * Kysely does it too, except in a transaction: a query waits for the previous
 * one of the connection, whatever its signal. Kysely goes first: the wait is
 * only given up in the next tick.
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
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onAbort = () => {
    timer = setTimeout(() => {
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the abort reason, like signal.throwIfAborted()
      aborted.reject(signal.reason);
    }, 0);
  };
  if (signal.aborted) {
    onAbort();
  }
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([aborted.promise, promise]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
};

/**
 * Wait for the close of a stream, it goes on in the background once `signal`
 * aborts.
 *
 * @throws {unknown} the error of the close, unless aborted
 */
const waitForClose = async (
  closed: Promise<unknown>,
  signal: AbortSignal | undefined
): Promise<void> => {
  try {
    await raceAbort(closed, signal);
  } catch (error) {
    if (signal?.aborted !== true) {
      throw error;
    }
  }
};

/**
 * Iterate until `signal` aborts, without waiting for the pending read nor for
 * the close: the database might not answer.
 *
 * @yields Each item
 * @throws {unknown} the error of the iterator, or the abort reason
 *
 * @internal
 */
export async function* iterateUntilAborted<T>(
  items: AsyncIterableIterator<T>,
  signal: AbortSignal | undefined
): AsyncGenerator<T, void, undefined> {
  let reading = false;
  try {
    for (;;) {
      reading = true;
      // oxlint-disable-next-line no-await-in-loop -- read in order
      const next = await raceAbort(items.next(), signal);
      reading = false;
      if (next.done === true) {
        // A cancelled query can end without error, never report it as complete
        signal?.throwIfAborted();
        return;
      }
      yield next.value;
    }
  } finally {
    const closed = items.return?.();
    if (reading) {
      // would wait for the read, which can last as long as the query
      void closed?.catch(() => undefined);
    } else if (closed !== undefined) {
      await waitForClose(closed, signal);
    }
  }
}

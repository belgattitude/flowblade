/** Time an aborted call waits for its tables to be dropped. */
const ABORTED_CLEANUP_MS = 1000;

/**
 * Wait for the drop of a table. Not for long once `signal` aborts: a
 * transaction of someone else might hold the connection for a long time. The
 * drop is then done in the background, when the connection is free.
 *
 * @throws {unknown} the error of the drop
 * @returns Whether the table is known to be dropped.
 */
export const waitForDrop = async (
  drop: Promise<unknown>,
  signal: AbortSignal | undefined,
  /** Aborted for another reason than `signal`. */
  isAborted = false
): Promise<boolean> => {
  const { promise, resolve } = Promise.withResolvers<false>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const startTimer = () => {
    timer = setTimeout(resolve, ABORTED_CLEANUP_MS, false);
  };
  if (signal?.aborted === true || isAborted) {
    startTimer();
  } else {
    // ie: the timeout expires during the drop
    signal?.addEventListener("abort", startTimer, { once: true });
  }
  try {
    return (await Promise.race([drop, promise])) !== false;
  } finally {
    signal?.removeEventListener("abort", startTimer);
    clearTimeout(timer);
  }
};

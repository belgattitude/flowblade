/** Give the lock back, calling it more than once is a no-op. */
export type ReleaseMutex = () => void;

/**
 * Lock held by one caller at a time, given in the order of the requests.
 *
 * @internal
 */
export class Mutex {
  #isLocked = false;
  readonly #queue: (() => void)[] = [];

  /**
   * @throws {unknown} the abort reason when `signal` aborts meanwhile
   */
  acquire = async (signal?: AbortSignal): Promise<ReleaseMutex> => {
    signal?.throwIfAborted();
    if (this.#isLocked) {
      await this.#wait(signal);
    }
    this.#isLocked = true;
    let isReleased = false;
    return () => {
      if (isReleased) {
        return;
      }
      isReleased = true;
      const grant = this.#queue.shift();
      if (grant === undefined) {
        this.#isLocked = false;
      } else {
        // it stays locked, for the next one
        grant();
      }
    };
  };

  async #wait(signal: AbortSignal | undefined): Promise<void> {
    const { promise, resolve, reject } = Promise.withResolvers<undefined>();
    const grant = () => {
      resolve(undefined);
    };
    const onAbort = () => {
      const index = this.#queue.indexOf(grant);
      if (index !== -1) {
        this.#queue.splice(index, 1);
        reject(signal?.reason);
      }
    };
    this.#queue.push(grant);
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      await promise;
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  }
}

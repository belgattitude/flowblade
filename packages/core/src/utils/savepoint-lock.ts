import type { AsyncLocalStorage } from "node:async_hooks";

/** Give the lock back, calling it more than once is a no-op. */
export type ReleaseLock = () => void;

type Waiter = { isSavepoint: boolean; grant: () => void };

type Holder = { readonly lock: SavepointLock; isReleased: boolean };

/** A savepoint holding the lock. */
export type SavepointHold = {
  readonly release: ReleaseLock;
  /** Run the callback of the savepoint. */
  readonly run: <T>(fn: () => Promise<T>) => Promise<T>;
};

/**
 * The locks held by the savepoint of the current callback, and by the ones
 * around it. Not a static import: core also targets the browsers, which have no
 * AsyncLocalStorage (a callback waiting for itself isn't detected there).
 */
const holders: AsyncLocalStorage<readonly Holder[]> | undefined = (() => {
  const { process } = globalThis as {
    process?: Partial<Pick<NodeJS.Process, "getBuiltinModule">>;
  };
  const hooks = process?.getBuiltinModule?.("node:async_hooks");
  return hooks === undefined ? undefined : new hooks.AsyncLocalStorage();
})();

const getHolders = (): readonly Holder[] =>
  (holders?.getStore() ?? []).filter((holder) => !holder.isReleased);

/**
 * Lock of a transaction (or of a savepoint, for its nested ones): undoing a
 * savepoint undoes all that ran since its start, so nothing else can run
 * meanwhile.
 *
 * The queries hold it together, a savepoint holds it alone. It's given in the
 * order of the requests.
 */
export class SavepointLock {
  #queries = 0;
  #isHeldBySavepoint = false;
  readonly #queue: Waiter[] = [];

  /**
   * Wait for the end of the open savepoint, then hold the lock for a query.
   *
   * @throws {Error} in the callback of the open savepoint: it would wait for itself
   * @throws {unknown} the abort reason when `signal` aborts meanwhile
   */
  acquireForQuery = async (signal?: AbortSignal): Promise<ReleaseLock> => {
    this.#assertNotHeldByCaller(
      "The savepoint of this callback is still open, run the queries with the datasource of this callback"
    );
    return await this.#acquire(false, signal);
  };

  /**
   * Wait for the running queries and the open savepoint, then hold the lock for
   * a savepoint.
   *
   * @throws {Error} in the callback of the open savepoint: it would wait for itself
   * @throws {unknown} the abort reason when `signal` aborts meanwhile
   */
  holdForSavepoint = async (signal?: AbortSignal): Promise<SavepointHold> => {
    this.#assertNotHeldByCaller(
      "The savepoint of this callback is still open, create a nested one with the datasource of this callback"
    );
    const current = getHolders();
    const release = await this.#acquire(true, signal);
    const holder: Holder = { lock: this, isReleased: false };
    return {
      release: () => {
        holder.isReleased = true;
        release();
      },
      run: async (fn) =>
        await (holders === undefined
          ? fn()
          : holders.run([...current, holder], fn)),
    };
  };

  /**
   * @throws {Error} when a callback around the caller holds the lock
   */
  #assertNotHeldByCaller(message: string): void {
    if (getHolders().some((holder) => holder.lock === this)) {
      throw new Error(message);
    }
  }

  #isFree(isSavepoint: boolean): boolean {
    return !this.#isHeldBySavepoint && !(isSavepoint && this.#queries > 0);
  }

  #take(isSavepoint: boolean): void {
    if (isSavepoint) {
      this.#isHeldBySavepoint = true;
    } else {
      this.#queries++;
    }
  }

  async #acquire(
    isSavepoint: boolean,
    signal: AbortSignal | undefined
  ): Promise<ReleaseLock> {
    signal?.throwIfAborted();
    if (this.#queue.length === 0 && this.#isFree(isSavepoint)) {
      this.#take(isSavepoint);
    } else {
      await this.#wait(isSavepoint, signal);
    }
    let isReleased = false;
    return () => {
      if (isReleased) {
        return;
      }
      isReleased = true;
      if (isSavepoint) {
        this.#isHeldBySavepoint = false;
      } else {
        this.#queries--;
      }
      this.#grantNext();
    };
  }

  #grantNext(): void {
    let [next] = this.#queue;
    while (next !== undefined && this.#isFree(next.isSavepoint)) {
      this.#queue.shift();
      this.#take(next.isSavepoint);
      next.grant();
      [next] = this.#queue;
    }
  }

  async #wait(
    isSavepoint: boolean,
    signal: AbortSignal | undefined
  ): Promise<void> {
    let onAbort: (() => void) | undefined;
    // not Promise.withResolvers(): not supported by the targeted browsers
    // oxlint-disable-next-line promise/avoid-new -- a queue has no promise api
    const granted = new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        isSavepoint,
        grant: () => {
          resolve();
        },
      };
      this.#queue.push(waiter);
      onAbort = () => {
        const index = this.#queue.indexOf(waiter);
        if (index !== -1) {
          this.#queue.splice(index, 1);
          // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the abort reason, like signal.throwIfAborted()
          reject(signal?.reason);
          // the ones behind it may not have to wait anymore
          this.#grantNext();
        }
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    try {
      await granted;
    } finally {
      if (onAbort !== undefined) {
        signal?.removeEventListener("abort", onAbort);
      }
    }
  }
}

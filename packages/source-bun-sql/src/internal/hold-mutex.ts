import { AsyncLocalStorage } from "node:async_hooks";

import type { Mutex } from "./mutex.ts";

/** A mutex held for a callback. */
export type MutexHold = {
  /** Calling it more than once is a no-op. */
  readonly release: () => void;
  /** Run the callback. */
  readonly run: <T>(fn: () => Promise<T>) => Promise<T>;
};

type Holder = { readonly mutex: Mutex; isReleased: boolean };

/** The mutexes held by the current callback, and by the ones around it. */
const holders = new AsyncLocalStorage<readonly Holder[]>();

/**
 * Wait for the mutex, then hold it during a callback.
 *
 * @throws {Error} with the `reentrantMessage`, in a callback that already holds it: it would wait for itself
 * @throws {unknown} the abort reason when `signal` aborts meanwhile
 *
 * @internal
 */
export const holdMutex = async (
  mutex: Mutex,
  params: { signal: AbortSignal | undefined; reentrantMessage: string }
): Promise<MutexHold> => {
  const current = (holders.getStore() ?? []).filter(
    (holder) => !holder.isReleased
  );
  if (current.some((holder) => holder.mutex === mutex)) {
    throw new Error(params.reentrantMessage);
  }
  const release = await mutex.acquire(params.signal);
  const holder: Holder = { mutex, isReleased: false };
  return {
    release: () => {
      holder.isReleased = true;
      release();
    },
    run: async (fn) => await holders.run([...current, holder], fn),
  };
};

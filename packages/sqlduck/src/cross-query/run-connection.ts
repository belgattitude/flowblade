import { AsyncLocalStorage } from "node:async_hooks";

import {
  type DuckdbDatasource,
  type DuckdbPriorityOptions,
  getConnectionLifecycle,
} from "@flowblade/source-duckdb";

import { waitForDrop } from "../utils/wait-for-drop.ts";

/**
 * The connection of a run: everything it does, from its first load to the drop
 * of its tables, is on this one. A run never waits for a second connection
 * while holding the first: runs waiting for each other would never end.
 */
export type RunConnection = {
  /** Runs on the connection, whatever the async context. */
  readonly dsDuck: DuckdbDatasource;
  /**
   * Call `fn` in the async context holding the connection: the datasources of
   * the manager use it there, rather than another one.
   */
  readonly runInContext: <T>(fn: () => T) => T;
  /** The connection isn't given back before the end of `work`. */
  readonly keepFor: <T>(work: Promise<T>) => Promise<T>;
  /** Aborted when the manager needs the connection back. */
  readonly closeSignal: AbortSignal | undefined;
  /**
   * Aborted at the end of the callback holding the connection. Undefined when
   * it was taken for this run: it's then given back by the run itself.
   */
  readonly endSignal?: AbortSignal | undefined;
  /**
   * Give the connection back. Doesn't wait long when aborted, nor for the works
   * of `keepFor()`: it's then given back later. Does nothing when the
   * connection wasn't taken for this run.
   */
  readonly giveBack: (isAborted: boolean) => Promise<void>;
};

/**
 * Whether the datasource has a connection now: its own, or the one of a manager
 * in a `withConnection()` or transaction callback.
 */
export const hasConnection = (dsDuck: DuckdbDatasource): boolean => {
  try {
    dsDuck.getConnection();
    return true;
  } catch {
    return false;
  }
};

/**
 * The connection the datasource already has, it stays the one of its owner.
 */
export const getCurrentConnection = (
  dsDuck: DuckdbDatasource
): RunConnection => {
  const { closeSignal, endSignal, track } = getConnectionLifecycle(
    dsDuck.getConnection()
  );
  return {
    dsDuck,
    runInContext: (fn) => fn(),
    keepFor: track,
    closeSignal,
    endSignal,
    giveBack: async () => undefined,
  };
};

/**
 * Wait for a connection of the `DuckdbConnectionManager` of the datasource, and
 * hold it until `giveBack()`.
 *
 * It's a `ds.withConnection()` whose callback ends with `giveBack()`: the rows
 * of a stream are read out of any callback.
 *
 * @throws {unknown} the abort reason when `signal` aborts meanwhile, or the error of the manager (ie: a `DuckdbAcquireTimeoutError`)
 */
export const takeConnection = async (
  dsDuck: DuckdbDatasource,
  options: DuckdbPriorityOptions & { signal: AbortSignal }
): Promise<RunConnection> => {
  const taken = Promise.withResolvers<RunConnection>();
  const done = Promise.withResolvers<undefined>();
  const givenBack = Promise.withResolvers<undefined>();
  const works = new Set<Promise<unknown>>();

  const hold = async (held: DuckdbDatasource): Promise<void> => {
    const { closeSignal, track } = getConnectionLifecycle(held.getConnection());
    taken.resolve({
      dsDuck: held,
      runInContext: AsyncLocalStorage.snapshot(),
      keepFor: async (work) => {
        works.add(work);
        try {
          return await track(work);
        } finally {
          works.delete(work);
        }
      },
      closeSignal,
      giveBack: async (isAborted) => {
        done.resolve(undefined);
        if (works.size === 0) {
          await waitForDrop(givenBack.promise, options.signal, isAborted);
        }
      },
    });
    await done.promise;
    // `withConnection()` only waits 5 seconds for a slow source
    await Promise.allSettled(works);
  };

  void (async () => {
    try {
      await dsDuck.withConnection(hold, options);
    } catch (error) {
      // Ignored once taken: the run is aborted by `closeSignal`
      taken.reject(error);
    } finally {
      givenBack.resolve(undefined);
    }
  })();
  return await taken.promise;
};

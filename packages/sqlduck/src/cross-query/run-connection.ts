import { AsyncLocalStorage } from "node:async_hooks";

import { combineSignals } from "@flowblade/core/datasource";
import type {
  DuckdbDatasource,
  DuckdbPriorityOptions,
} from "@flowblade/source-duckdb";
import { getConnectionLifecycle } from "@flowblade/source-duckdb/connection";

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
  /**
   * `runInContext()` for a callback of the user. It can still run once the
   * connection is given back (ie: `cross.close()`): its next queries are then
   * refused, rather than run on another connection.
   */
  readonly runCallback: <T>(fn: () => Promise<T> | T) => Promise<T>;
  /** The connection isn't given back before the end of `work`. */
  readonly keepFor: <T>(work: Promise<T>) => Promise<T>;
  /**
   * Wait for one of the `maxConnections` of the manager, once the sources are
   * loaded. Undefined when there is nothing to wait for.
   */
  readonly takeTurn:
    | ((signal: AbortSignal | undefined) => Promise<void>)
    | undefined;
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
    runCallback: async (fn) => await fn(),
    keepFor: track,
    // its owner did, or loads its own sources
    takeTurn: undefined,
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
    const { closeSignal, track, takeTurn, refuseLateQueries } =
      getConnectionLifecycle(held.getConnection());
    const runInContext = AsyncLocalStorage.snapshot();
    let running = 0;
    taken.resolve({
      dsDuck: held,
      runInContext,
      runCallback: async (fn) => {
        running++;
        try {
          return await runInContext(fn);
        } finally {
          running--;
          if (running === 0) {
            refuseLateQueries(undefined);
          }
        }
      },
      keepFor: async (work) => {
        works.add(work);
        try {
          return await track(work);
        } finally {
          works.delete(work);
        }
      },
      takeTurn,
      closeSignal,
      giveBack: async (isAborted) => {
        if (running > 0) {
          refuseLateQueries(combineSignals(options.signal, closeSignal));
        }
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
      await dsDuck.withConnection(hold, { ...options, isLoading: true });
    } catch (error) {
      // Ignored once taken: the run is aborted by `closeSignal`
      taken.reject(error);
    } finally {
      givenBack.resolve(undefined);
    }
  })();
  return await taken.promise;
};

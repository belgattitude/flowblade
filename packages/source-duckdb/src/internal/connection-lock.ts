import { AsyncLocalStorage } from "node:async_hooks";

import type { DuckDBConnection } from "@duckdb/node-api";
import {
  settleAfterAbort,
  type TransactionBeginContext,
} from "@flowblade/core/datasource";

import { DuckdbAcquireTimeoutError } from "../connection/duckdb-timeout-errors.ts";
import {
  Activity,
  getConnectionActivity,
  getConnectionLimits,
  MAX_TIMER_MS,
  waitWhileRunning,
  watchIdle,
} from "./connection-limits.ts";

/**
 * Context of a transaction datasource: the transaction signal and the
 * reporting of its queries to `runTransaction()`.
 *
 * @internal
 */
export type DuckdbTransactionContext = TransactionBeginContext & {
  signal: AbortSignal | undefined;
};

type Waiter = {
  exclusive: boolean;
  grant: () => void;
};

/**
 * Release a lock, calling it more than once is a no-op.
 */
export type ReleaseLock = () => void;

/**
 * Async shared / exclusive lock (readers-writer), granted in request order:
 * - shared: queries and streams, run concurrently while no exclusive is
 *   held or waiting,
 * - exclusive: transactions, wait for the running queries and streams and
 *   hold the connection until released.
 *
 * Waiting with an aborted `signal` rejects with the abort reason. Without
 * `signal`, the wait still ends after a timeout: the holder might be waiting
 * for the waiter.
 *
 * @internal
 */
export class SharedExclusiveLock {
  #shared = 0;
  #exclusive = false;
  readonly #queue: Waiter[] = [];
  readonly #getTimeoutMs: () => number;
  readonly #isRunning: () => boolean;

  constructor(params?: {
    /** Maximum wait in milliseconds, no limit by default. */
    getTimeoutMs?: () => number;
    /** Something is running: the timeout starts again rather than end. */
    isRunning?: () => boolean;
  }) {
    this.#getTimeoutMs = params?.getTimeoutMs ?? (() => Infinity);
    this.#isRunning = params?.isRunning ?? (() => false);
  }

  /**
   * @throws {DuckdbAcquireTimeoutError} when it waits for longer than the timeout
   * @throws {unknown} the abort reason when `signal` aborts meanwhile
   */
  acquireShared = (signal?: AbortSignal): Promise<ReleaseLock> =>
    this.#acquire(false, signal);

  /**
   * Whether acquiring a shared lock now would wait (ie: for a transaction).
   */
  isSharedBusy = (): boolean =>
    this.#queue.length > 0 || !this.#canGrant(false);

  /**
   * @throws {DuckdbAcquireTimeoutError} when it waits for longer than the timeout
   * @throws {unknown} the abort reason when `signal` aborts meanwhile
   */
  acquireExclusive = (
    signal?: AbortSignal,
    timeoutMs?: number
  ): Promise<ReleaseLock> => this.#acquire(true, signal, timeoutMs);

  #canGrant(exclusive: boolean): boolean {
    return !this.#exclusive && (!exclusive || this.#shared === 0);
  }

  #take(exclusive: boolean): ReleaseLock {
    if (exclusive) {
      this.#exclusive = true;
    } else {
      this.#shared++;
    }
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      if (exclusive) {
        this.#exclusive = false;
      } else {
        this.#shared--;
      }
      this.#drain();
    };
  }

  #drain(): void {
    let [head] = this.#queue;
    while (head !== undefined && this.#canGrant(head.exclusive)) {
      this.#queue.shift();
      head.grant();
      [head] = this.#queue;
    }
  }

  async #acquire(
    exclusive: boolean,
    signal: AbortSignal | undefined,
    timeoutMs = this.#getTimeoutMs()
  ): Promise<ReleaseLock> {
    signal?.throwIfAborted();
    // FIFO: never pass a waiter, an exclusive one would starve
    if (this.#queue.length === 0 && this.#canGrant(exclusive)) {
      return this.#take(exclusive);
    }
    const { promise, resolve, reject } = Promise.withResolvers<ReleaseLock>();
    const waiter: Waiter = {
      exclusive,
      grant: () => {
        resolve(this.#take(exclusive));
      },
    };
    const giveUp = (reason: unknown) => {
      const idx = this.#queue.indexOf(waiter);
      if (idx !== -1) {
        this.#queue.splice(idx, 1);
        // the removed waiter might have blocked the next ones
        this.#drain();
      }
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the abort reason, like signal.throwIfAborted()
      reject(reason);
    };
    const onAbort = () => {
      giveUp(signal?.reason);
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startTimer = () => {
      timer = setTimeout(
        () => {
          if (this.#isRunning()) {
            startTimer();
            return;
          }
          giveUp(
            new DuckdbAcquireTimeoutError(
              `The DuckDB connection is still in use after ${timeoutMs}ms, by a transaction, a stream or withConnectionLock()`
            )
          );
        },
        Math.min(timeoutMs, MAX_TIMER_MS)
      );
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    this.#queue.push(waiter);
    if (timeoutMs !== Infinity) {
      startTimer();
    }
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}

/**
 * The lock held by an async context: by a transaction callback (exclusive,
 * with its `transaction`) or a `withConnectionLock()` callback (shared).
 *
 * @internal
 */
export type ConnectionHold = {
  readonly lock: SharedExclusiveLock;
  /**
   * Set when the lock is released: the async tasks started in the context
   * and still running then wait for the lock like any other.
   */
  released: boolean;
  /**
   * The callback still runs. Released meanwhile (its transaction is aborted),
   * its context keeps the transaction, which refuses the queries.
   */
  running?: boolean;
  readonly transaction?: DuckdbTransactionContext;
  /** What the holder runs, the others can use the connection as well. */
  readonly activity?: Activity;
  /** Aborted when the holder has to stop. */
  readonly signal?: AbortSignal;
};

const holdStorage = new AsyncLocalStorage<readonly ConnectionHold[]>();

const isHeld = (hold: { released: boolean; running?: boolean }): boolean =>
  !hold.released || hold.running === true;

/**
 * Add a hold to the ones of the async context. Without the released ones: a
 * callback can start the next one (ie: a polling loop), forever.
 *
 * @internal
 */
export const addHold = <
  T extends {
    released: boolean;
    running?: boolean;
    abandoned?: AbortSignal | undefined;
  },
>(
  holds: readonly T[] | undefined,
  hold: T
): readonly T[] => [
  ...(holds ?? []).filter((h) => isHeld(h) || h.abandoned !== undefined),
  hold,
];

/**
 * Return the hold of the lock by the current async context, if any.
 *
 * @internal
 */
export const getContextHold = (
  lock: SharedExclusiveLock
): ConnectionHold | undefined =>
  holdStorage
    .getStore()
    ?.findLast((hold) => hold.lock === lock && isHeld(hold));

/**
 * Run `fn` in an async context holding the lock.
 *
 * @internal
 */
export const runWithHold = <T>(hold: ConnectionHold, fn: () => T): T =>
  holdStorage.run(addHold(holdStorage.getStore(), hold), fn);

/**
 * The connection of a provider held by an async context (a transaction or
 * `withConnection()` callback): the queries of the datasources using this
 * provider run on it rather than waiting for another one, maybe forever.
 *
 * @internal
 */
export type ProviderHold = {
  readonly provider: object;
  readonly connection: DuckDBConnection;
  /** Set when the connection is given back. */
  released: boolean;
  /** The callback of the transaction still runs, see `ConnectionHold`. */
  running?: boolean;
  /**
   * What aborted a `withConnection()` whose callback still runs: its connection
   * is given back, and it doesn't get another one. See also
   * `refuseLateQueries()` of the lifecycle.
   */
  abandoned?: AbortSignal | undefined;
};

const providerHoldStorage = new AsyncLocalStorage<readonly ProviderHold[]>();

/**
 * Return the connection of the provider held by the current async context.
 *
 * @internal
 */
export const getHeldConnection = (
  provider: object
): DuckDBConnection | undefined =>
  providerHoldStorage
    .getStore()
    ?.findLast((hold) => hold.provider === provider && isHeld(hold))
    ?.connection;

/**
 * Return the provider of a connection held by the current async context.
 *
 * @internal
 */
export const getHeldProvider = (
  connection: DuckDBConnection
): object | undefined =>
  providerHoldStorage
    .getStore()
    ?.findLast((hold) => hold.connection === connection && isHeld(hold))
    ?.provider;

/**
 * Return the aborted signal when the current async context is a callback that
 * goes on after the end of its `withConnection()`.
 *
 * @internal
 */
export const getAbandonedSignal = (provider: object): AbortSignal | undefined =>
  getHeldConnection(provider) === undefined
    ? providerHoldStorage
        .getStore()
        ?.findLast(
          (hold) => hold.provider === provider && hold.abandoned !== undefined
        )?.abandoned
    : undefined;

/**
 * Run `fn` in an async context holding a connection of the provider.
 *
 * @internal
 */
export const runWithProviderHold = <T>(hold: ProviderHold, fn: () => T): T =>
  providerHoldStorage.run(addHold(providerHoldStorage.getStore(), hold), fn);

const leaseSignals = new WeakMap<DuckDBConnection, AbortSignal>();

/**
 * Remember the signal of a leased connection, for all the datasources using
 * this connection.
 *
 * @internal
 */
export const setLeaseSignal = (
  connection: DuckDBConnection,
  signal: AbortSignal | undefined
): void => {
  if (signal === undefined) {
    // a provider can give the same connection again
    leaseSignals.delete(connection);
  } else {
    leaseSignals.set(connection, signal);
  }
};

/**
 * The signal aborted when the provider of the connection needs it back.
 *
 * @internal
 */
export const getLeaseSignal = (
  connection: DuckDBConnection
): AbortSignal | undefined => leaseSignals.get(connection);

type TakeTurn = (signal: AbortSignal | undefined) => Promise<void>;

const leaseTurns = new WeakMap<DuckDBConnection, TakeTurn>();

/**
 * Remember how a connection acquired with `isLoading` waits for its turn.
 *
 * @internal
 */
export const setLeaseTurn = (
  connection: DuckDBConnection,
  takeTurn: TakeTurn
): void => {
  leaseTurns.set(connection, takeTurn);
};

const connectionWork = new WeakMap<DuckDBConnection, Set<Promise<unknown>>>();

const streamSignals = new WeakMap<DuckDBConnection, AbortSignal>();

/** The signals of the connections given back, already aborted. */
const endedSignals = new WeakMap<DuckDBConnection, AbortSignal>();

/**
 * The signal closing the streams of a connection at the end of its scope.
 *
 * @internal
 */
export const getStreamSignal = (
  connection: DuckDBConnection
): AbortSignal | undefined => streamSignals.get(connection);

/**
 * Remember what must end before the connection of a `withConnection()` or
 * transaction callback is given back, ie: a query waiting for a retry doesn't
 * hold it.
 *
 * @internal
 */
export const trackConnectionWork = <T>(
  connection: DuckDBConnection,
  work: Promise<T>
): Promise<T> => {
  const pending = connectionWork.get(connection);
  if (pending !== undefined) {
    pending.add(work);
    void (async () => {
      await Promise.allSettled([work]);
      pending.delete(work);
    })();
  }
  return work;
};

/**
 * The use of a connection of a provider by a `withConnection()` or transaction
 * callback.
 *
 * @internal
 */
export type ConnectionScope = {
  /**
   * The callback has ended: close the streams left open, and wait for the rest
   * of the work on the connection. Not for the one that is stuck.
   *
   * @returns Whether all the work has ended.
   */
  end: (reason: Error) => Promise<boolean>;
  /** The connection is given back, a provider can give the same one again. */
  clear: () => void;
};

/**
 * @internal
 */
export const startConnectionScope = (
  connection: DuckDBConnection
): ConnectionScope => {
  const ended = new AbortController();
  const pending = new Set<Promise<unknown>>();
  streamSignals.set(connection, ended.signal);
  connectionWork.set(connection, pending);
  endedSignals.delete(connection);
  return {
    end: async (reason) => {
      ended.abort(reason);
      const activity = getConnectionActivity(connection);
      while (pending.size > 0) {
        // oxlint-disable-next-line no-await-in-loop -- more can start meanwhile
        if (!(await waitWhileRunning(activity, Promise.allSettled(pending)))) {
          return false;
        }
      }
      return true;
    },
    clear: () => {
      streamSignals.delete(connection);
      connectionWork.delete(connection);
      endedSignals.set(connection, ended.signal);
    },
  };
};

/**
 * When a connection is given back, for the libraries keeping something on it
 * between two queries (ie: temporary tables). Nothing happens on a connection
 * that isn't provided by a `DuckdbConnectionManager`: its signals are undefined.
 */
export type DuckdbConnectionLifecycle = {
  /**
   * Aborted when the manager closes, just before it closes the connection:
   * the queries of the datasources on it are refused.
   */
  readonly closeSignal: AbortSignal | undefined;
  /**
   * Aborted when the `withConnection()` callback ends, or after the commit or
   * the rollback of a transaction. Stays aborted once the connection is given
   * back.
   */
  readonly endSignal: AbortSignal | undefined;
  /**
   * The end of `withConnection()`, or of the transaction, waits for this
   * promise, which must settle once `endSignal` or `closeSignal` aborts. It
   * waits for up to 5 seconds when nothing runs on the connection.
   */
  readonly track: <T>(work: Promise<T>) => Promise<T>;
  /**
   * For a connection acquired with `isLoading`: wait for one of the
   * `maxConnections` before its first query, like any other call. Rejects with
   * the reason of the aborted `signal`, or with a `DuckdbAcquireTimeoutError`:
   * the connection is still held, to clean up. Also rejects once the
   * connection was released. Undefined for the other connections.
   */
  readonly takeTurn:
    | ((signal: AbortSignal | undefined) => Promise<void>)
    | undefined;
  /**
   * The connection is still used although nothing runs on it, ie: receiving
   * rows to insert. It isn't given back after `idleTimeoutMs`. Get it in the
   * callback of `withConnectionLock()` when there is one.
   */
  readonly markActive: () => void;
  /**
   * For a library ending its `withConnection()` while a callback of its user
   * still runs in it: the next queries of this callback fail with the reason of
   * the aborted `signal`, they don't get another connection. Call it again with
   * `undefined` once the callback has ended. Get it in the callback of
   * `withConnection()`.
   */
  readonly refuseLateQueries: (signal: AbortSignal | undefined) => void;
};

/**
 * @example
 * ```typescript
 * import {
 *   getConnectionLifecycle,
 *   runOnConnection,
 * } from "@flowblade/source-duckdb/connection";
 *
 * const connection = ds.getConnection();
 * const { endSignal, track } = getConnectionLifecycle(connection);
 * const cleanup = () =>
 *   runOnConnection(connection, undefined, () =>
 *     connection.run("DROP TABLE IF EXISTS staging")
 *   );
 * endSignal?.addEventListener("abort", () => track(cleanup()), { once: true });
 * ```
 */
export const getConnectionLifecycle = (
  connection: DuckDBConnection
): DuckdbConnectionLifecycle => {
  const activity = getConnectionActivity(connection);
  // oxlint-disable-next-line no-use-before-define -- only called later
  const hold = getContextHold(getConnectionLock(connection));
  const providerHold = providerHoldStorage
    .getStore()
    ?.findLast((h) => h.connection === connection && isHeld(h));
  return {
    closeSignal: getLeaseSignal(connection),
    endSignal: getStreamSignal(connection) ?? endedSignals.get(connection),
    track: (work) => trackConnectionWork(connection, work),
    takeTurn: leaseTurns.get(connection),
    markActive: () => {
      activity.markUsed();
      hold?.activity?.markUsed();
    },
    refuseLateQueries: (signal) => {
      if (providerHold !== undefined) {
        providerHold.abandoned = signal;
      }
    },
  };
};

const connectionLocks = new WeakMap<DuckDBConnection, SharedExclusiveLock>();

/**
 * Lock of a connection, shared by all the datasources using it.
 *
 * @internal
 */
export const getConnectionLock = (
  connection: DuckDBConnection
): SharedExclusiveLock => {
  let lock = connectionLocks.get(connection);
  if (lock === undefined) {
    lock = new SharedExclusiveLock({
      getTimeoutMs: () => getConnectionLimits(connection).acquireTimeoutMs,
      isRunning: getConnectionActivity(connection).isRunning,
    });
    connectionLocks.set(connection, lock);
  }
  return lock;
};

/** Whether a transaction accepts queries, also true without transaction. */
const isActive = (
  transaction: DuckdbTransactionContext | undefined
): boolean => {
  try {
    transaction?.assertActive();
    return true;
  } catch {
    return false;
  }
};

/** For the transactions without signal. */
const neverAborted = new AbortController().signal;

/**
 * Run `fn` holding the lock of a DuckDB connection, for code using the
 * connection directly (ie: `getConnection()`): a `DuckdbDatasource`
 * transaction on the same connection doesn't begin while `fn` runs, and `fn`
 * waits for a running one.
 *
 * - Reentrant: in `fn`, the datasource queries and nested `withConnectionLock()`
 *   calls on the same connection don't wait for the lock again.
 * - In a transaction callback (the connection is held by the transaction),
 *   `fn` runs in the transaction: an error thrown by `fn` prevents the commit.
 * - Beginning a transaction on the same connection in `fn` fails, it would
 *   wait for `fn` forever.
 * - The connection isn't locked forever: when `fn` runs nothing with
 *   `runOnConnection()` or a datasource for `idleTimeoutMs` (10 minutes by
 *   default, see `DuckdbDatasource`), its `signal` aborts and the lock is
 *   released.
 *
 * @throws {unknown} the error of `fn`, rethrown as is (in a transaction it also fails the transaction)
 * @throws {unknown} the abort reason when `options.signal` aborts while waiting for the lock
 * @throws {DuckdbAcquireTimeoutError} when the connection is still in use after `acquireTimeoutMs` (30 seconds by default), and isn't running a query. Never with `options.exclusive`
 * @throws {DuckdbIdleTimeoutError} when `fn` runs nothing on the connection for `idleTimeoutMs`
 * @throws {Error} when called in a transaction callback that has already ended, unless `options.afterTransaction` is set
 *
 * @example
 * ```typescript
 * import {
 *   runOnConnection,
 *   withConnectionLock,
 * } from "@flowblade/source-duckdb/connection";
 *
 * const conn = ds.getConnection();
 * await withConnectionLock(conn, async (signal) => {
 *   const appender = await runOnConnection(conn, signal, () =>
 *     conn.createAppender("product")
 *   );
 *   // waits for the running query, without blocking Node.js
 *   await runOnConnection(conn, signal, async () => {
 *     for (const { id, name } of products) {
 *       appender.appendInteger(id);
 *       appender.appendVarchar(name);
 *       appender.endRow();
 *     }
 *     appender.closeSync(); // writes the rows
 *   });
 * });
 * ```
 */
export const withConnectionLock = async <T>(
  connection: DuckDBConnection,
  /** Its `signal` aborts when it has to stop, ie: the transaction is aborted. */
  fn: (signal: AbortSignal) => Promise<T>,
  options?: {
    /**
     * Stop waiting for the lock, rejects with the abort reason.
     */
    signal?: AbortSignal;
    /**
     * When the callback of the transaction has already ended (ie: called by
     * something it didn't await), run `fn` after the commit or the rollback
     * rather than fail. For a cleanup.
     * @default false
     */
    afterTransaction?: boolean;
    /**
     * Run `fn` alone: also wait for the streams being read and for the
     * transaction this call is made in, for as long as they last. The queries
     * sent meanwhile run after `fn`. For a cleanup they would refuse. Don't
     * await it in them, nor in another `withConnectionLock()`: it would wait
     * for itself.
     * @default false
     */
    exclusive?: boolean;
  }
): Promise<T> => {
  const lock = getConnectionLock(connection);
  const isExclusive = options?.exclusive === true;
  const hold = isExclusive ? undefined : getContextHold(lock);
  const isAfterTransaction =
    options?.afterTransaction === true && !isActive(hold?.transaction);
  if (hold !== undefined && !isAfterTransaction) {
    const { transaction } = hold;
    if (transaction === undefined) {
      return await fn(hold.signal ?? neverAborted);
    }
    transaction.assertActive();
    const { signal = neverAborted } = transaction;
    // tracked: the transaction never ends before it, even when not awaited
    return await transaction.trackQuery(
      (async () => {
        try {
          // the end of the transaction waits for it
          return await settleAfterAbort(fn(signal), signal);
        } catch (error) {
          transaction.onQueryFailed(error);
          throw error;
        }
      })()
    );
  }
  const release = await (isExclusive
    ? // no timeout: a stream or a transaction left idle is closed
      lock.acquireExclusive(options?.signal, Infinity)
    : lock.acquireShared(options?.signal));
  const idle = new AbortController();
  const activity = new Activity();
  const newHold: ConnectionHold = {
    lock,
    released: false,
    activity,
    signal: idle.signal,
  };
  const stopWatching = watchIdle({
    activity,
    idleTimeoutMs: getConnectionLimits(connection).idleTimeoutMs,
    onIdle: (error) => {
      idle.abort(error);
    },
  });
  try {
    return await settleAfterAbort(
      runWithHold(newHold, () => fn(idle.signal)),
      idle.signal
    );
  } finally {
    stopWatching();
    newHold.released = true;
    release();
  }
};

/**
 * Whether the current async context runs in a `DuckdbDatasource` transaction
 * callback on this connection: its queries run in the transaction (ie: skip
 * a CHECKPOINT, DuckDB can't checkpoint in a transaction).
 *
 * @example
 * ```typescript
 * import { isInConnectionTransaction } from "@flowblade/source-duckdb/connection";
 *
 * if (!isInConnectionTransaction(conn)) {
 *   await conn.run("CHECKPOINT");
 * }
 * ```
 */
export const isInConnectionTransaction = (
  connection: DuckDBConnection
): boolean =>
  getContextHold(getConnectionLock(connection))?.transaction !== undefined;

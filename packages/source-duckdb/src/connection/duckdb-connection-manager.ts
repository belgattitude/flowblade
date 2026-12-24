import type { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { assertNumericDelay } from "@flowblade/core/datasource";
import PQueue from "p-queue";

import {
  DEFAULT_LIMITS,
  getConnectionActivity,
  MAX_TIMER_MS,
  RELEASE_TIMEOUT_MS,
  setConnectionLimits,
  watchIdle,
} from "../internal/connection-limits.ts";
import { setLeaseSignal, setLeaseTurn } from "../internal/connection-lock.ts";
import { interruptQuery } from "../internal/interrupt-query.ts";
import type {
  DuckdbAcquireOptions,
  DuckdbConnectionLease,
  DuckdbConnectionProvider,
  DuckdbPriority,
} from "./duckdb-connection-provider.ts";
import { DuckdbQueueFullError } from "./duckdb-queue-full-error.ts";
import { DuckdbAcquireTimeoutError } from "./duckdb-timeout-errors.ts";

/**
 * Half of the default thread pool of Node.js: a running query keeps one of its
 * threads busy, the others are left to the rest of the process (files, dns...).
 */
const DEFAULT_MAX_CONNECTIONS = 2;
/** Or `maxConnections` when it's higher. */
const DEFAULT_MAX_LOADING_CONNECTIONS = 16;
const DEFAULT_CLOSE_GRACE_PERIOD_MS = 5000;
/** Time for the aborted queries to end, before closing their connection. */
const ABORT_SETTLE_MS = 250;
/** For p-queue, the highest first. */
const PRIORITY_LEVELS: ReadonlyMap<DuckdbPriority, number> = new Map([
  ["low", -1],
  ["normal", 0],
  ["high", 1],
]);

export type DuckdbConnectionManagerParams = {
  /**
   * The instance to open the connections from, ie: `connection.instance` to
   * work on the database of an existing connection. It's yours: `close()`
   * doesn't close it.
   */
  instance: DuckDBInstance;
  /**
   * Number of connections used at the same time, the other calls wait.
   *
   * DuckDB already runs a query on several threads: more connections let the
   * short queries run next to the long ones, more than they speed up the long
   * ones.
   *
   * Each running query keeps a thread of the Node.js pool busy, which has 4 by
   * default: with as many connections, long queries would block the file
   * reads, the dns lookups... of the process. Keep it lower, or start Node.js
   * with a larger `UV_THREADPOOL_SIZE`.
   *
   * The connections of the `CrossQuery` calls loading their sources aren't
   * counted, see `maxLoadingConnections`.
   * @default 2
   */
  maxConnections?: number;
  /**
   * Number of `CrossQuery` calls loading their sources at the same time, on top
   * of `maxConnections`: they mostly wait for the other databases, which uses no
   * thread. A call then waits for one of the `maxConnections` to run its DuckDB
   * query, with its tables loaded.
   *
   * It limits the queries sent to the other databases (up to the `concurrency`
   * of the `CrossQuery` for each call), the memory of the loaded tables, and the
   * inserts of their rows in DuckDB.
   * @default 16, or `maxConnections` when it's higher
   */
  maxLoadingConnections?: number;
  /**
   * Maximum number of calls waiting for a connection. The next ones are refused
   * right away with a `DuckdbQueueFullError`, whatever their priority, rather
   * than after `acquireTimeoutMs`. `0` refuses a call as soon as all the
   * connections are in use, `Infinity` never refuses.
   *
   * A `CrossQuery` call loading its sources has its place in this limit, as if it
   * used a connection: it needs one of the `maxConnections` next.
   * @default Infinity
   */
  maxQueueSize?: number;
  /**
   * Who gets the next available connection:
   * - `"priority"`: the highest `priority`, then the first to ask. A low
   *   priority can wait for as long as higher ones keep coming.
   * - `"fifo"`: the first to ask, the priorities are ignored.
   * @default "priority"
   */
  scheduling?: "priority" | "fifo";
  /**
   * Maximum time in milliseconds to wait for a connection, a
   * `DuckdbAcquireTimeoutError` is then thrown. It prevents a call from
   * waiting forever, ie: a query run while iterating over a stream that holds
   * the last connection. `Infinity` disables it.
   * @default 30_000 (30 seconds)
   */
  acquireTimeoutMs?: number;
  /**
   * Maximum time in milliseconds to keep a connection without running anything
   * on it, ie: a stream not read anymore, or a transaction whose callback never
   * ends. It's then aborted with a `DuckdbIdleTimeoutError` as `cause`, and the
   * connection is given back. `Infinity` disables it.
   *
   * It never stops a running query, however long it takes. The ones run directly
   * on the connection aren't known, see `runOnConnection()`.
   * @default 600_000 (10 minutes)
   */
  idleTimeoutMs?: number;
  /**
   * Default grace period of `close()` in milliseconds: the maximum time to wait
   * for the connections in use before aborting their queries, `0` aborts them
   * right away.
   * @default 5_000 (5 seconds)
   */
  closeGracePeriodMs?: number;
  /**
   * Set up each connection before its use, ie: `USE`, `SET SESSION`. It runs
   * for every query, stream and transaction: keep it short.
   *
   * @example
   * ```typescript
   * onConnect: async (connection) => {
   *   await connection.run("USE analytics");
   * },
   * ```
   */
  onConnect?: (connection: DuckDBConnection) => Promise<void> | void;
};

/**
 * The manager was closed. It's the `cause` of the error of a query:
 * - "ABORTED": it was running at the end of the grace period of `close()`,
 * - "QUERY_FAILED": it was waiting for a connection, or run after `close()`.
 */
export class DuckdbManagerClosedError extends Error {
  override readonly name = "DuckdbManagerClosedError";

  constructor() {
    super("DuckdbConnectionManager is closed");
  }
}

/**
 * @throws {RangeError} when it isn't a positive integer
 */
const assertPositiveInteger = (name: string, value: number): void => {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer, got ${value}`);
  }
};

/**
 * @throws {RangeError} when it isn't a non-negative integer or `Infinity`
 */
const assertMaxQueueSize = (value: number): void => {
  if (value !== Infinity && !(Number.isSafeInteger(value) && value >= 0)) {
    throw new RangeError(
      `maxQueueSize must be a non-negative integer or Infinity, got ${value}`
    );
  }
};

/**
 * Run the queries of a `DuckdbDatasource` on several connections of the same
 * database, up to `maxConnections` at a time. The others wait in a queue
 * ordered by priority.
 *
 * Each query, stream and transaction has a connection of its own:
 * - transactions run concurrently, and don't block the other queries,
 * - queries run while a stream is being read,
 * - an abort only interrupts its own query.
 *
 * The connection is opened for the call and closed afterwards (it costs around
 * 10 microseconds): the state of a session (`USE`, `SET VARIABLE`, `TEMP`
 * tables...) never reaches another query. Use `ds.withConnection()` to run
 * several queries on the same one: they can be sent concurrently, but DuckDB
 * runs them one at a time.
 *
 * Tables, attached databases and global settings are shared, as they belong to
 * the instance.
 *
 * @example
 * ```typescript
 * import { DuckDBInstance } from "@duckdb/node-api";
 * import { DuckdbDatasource } from "@flowblade/source-duckdb";
 * import { DuckdbConnectionManager } from "@flowblade/source-duckdb/connection-manager";
 *
 * const manager = new DuckdbConnectionManager({
 *   instance: await DuckDBInstance.create("/data/app.duckdb"),
 *   maxConnections: 2,
 * });
 *
 * // Datasources sharing the connections, the dashboards are served first
 * const dashboards = new DuckdbDatasource({ connection: manager, priority: "high" });
 * const reports = new DuckdbDatasource({ connection: manager, priority: "low" });
 *
 * await reports.query(slowQuery);
 * await reports.query(urgentQuery, { priority: "high" }); // the query wins
 *
 * await manager.close();
 * ```
 */
export class DuckdbConnectionManager implements DuckdbConnectionProvider {
  readonly #instance: DuckDBInstance;
  readonly #maxConnections: number;
  readonly #maxLoadingConnections: number;
  readonly #maxQueueSize: number;
  readonly #scheduling: "priority" | "fifo";
  readonly #acquireTimeoutMs: number;
  /** The `idleTimeoutMs` of the constructor, or its default. */
  readonly idleTimeoutMs: number;
  readonly #closeGracePeriodMs: number;
  readonly #onConnect: DuckdbConnectionManagerParams["onConnect"];
  /** One job per connection in use, pending until its release. */
  readonly #queue: PQueue;
  /** Same, for the connections that wait for something else than DuckDB. */
  readonly #loadingQueue: PQueue;
  /** Exact, while the queues count a released slot a bit later. */
  #slotsInUse = 0;
  #loadingSlotsInUse = 0;
  /** The loading connections waiting for their turn, in both queues. */
  #takingTurn = 0;
  /** The connections in use, with what aborts their queries. */
  readonly #leased = new Map<
    DuckDBConnection,
    { closing: AbortController; release: () => void }
  >();
  /** Aborted on close, to reject the waiting calls. */
  readonly #closed = new AbortController();
  #closing: Promise<void> | undefined;

  /**
   * @throws {RangeError} when `maxConnections` or `maxLoadingConnections` isn't a positive integer, `maxQueueSize` a non-negative one or `Infinity`, `acquireTimeoutMs` and `idleTimeoutMs` a positive number, or `closeGracePeriodMs` a non-negative finite number
   */
  constructor(params: DuckdbConnectionManagerParams) {
    const {
      instance,
      maxConnections = DEFAULT_MAX_CONNECTIONS,
      maxLoadingConnections = Math.max(
        DEFAULT_MAX_LOADING_CONNECTIONS,
        maxConnections
      ),
      maxQueueSize = Infinity,
      scheduling = "priority",
      acquireTimeoutMs = DEFAULT_LIMITS.acquireTimeoutMs,
      idleTimeoutMs = DEFAULT_LIMITS.idleTimeoutMs,
      closeGracePeriodMs = DEFAULT_CLOSE_GRACE_PERIOD_MS,
      onConnect,
    } = params;
    assertPositiveInteger("maxConnections", maxConnections);
    assertPositiveInteger("maxLoadingConnections", maxLoadingConnections);
    assertMaxQueueSize(maxQueueSize);
    assertNumericDelay("acquireTimeoutMs", acquireTimeoutMs, "positive");
    assertNumericDelay("idleTimeoutMs", idleTimeoutMs, "positive");
    assertNumericDelay(
      "closeGracePeriodMs",
      closeGracePeriodMs,
      "non-negative finite"
    );
    this.#instance = instance;
    this.#maxConnections = maxConnections;
    this.#maxQueueSize = maxQueueSize;
    this.#queue = new PQueue({ concurrency: maxConnections });
    this.#maxLoadingConnections = maxLoadingConnections;
    this.#loadingQueue = new PQueue({ concurrency: maxLoadingConnections });
    this.#scheduling = scheduling;
    this.#acquireTimeoutMs = acquireTimeoutMs;
    this.idleTimeoutMs = idleTimeoutMs;
    this.#closeGracePeriodMs = closeGracePeriodMs;
    this.#onConnect = onConnect;
  }

  /**
   * The connections in use and the calls waiting for one, ie: for monitoring.
   * Each call is counted once: a `CrossQuery` call is `loading` its sources, then
   * `waiting` for one of the `maxConnections`, then `active`.
   */
  getStats = (): {
    active: number;
    waiting: number;
    maxConnections: number;
    loading: number;
    maxLoadingConnections: number;
  } => {
    return {
      active: this.#queue.pending,
      waiting: this.#queue.size + this.#loadingQueue.size,
      maxConnections: this.#maxConnections,
      loading: this.#loadingSlotsInUse - this.#takingTurn,
      maxLoadingConnections: this.#maxLoadingConnections,
    };
  };

  readonly #countSlot = (isLoading: boolean, count: 1 | -1): void => {
    if (isLoading) {
      this.#loadingSlotsInUse += count;
    } else {
      this.#slotsInUse += count;
    }
  };

  /**
   * Get a connection, waiting for one when they are all in use. The
   * datasource does it for you, prefer `ds.withConnection()`: a connection
   * not released is lost.
   *
   * @throws {DuckdbQueueFullError} when the queue is full, see `maxQueueSize`
   * @throws {DuckdbAcquireTimeoutError} when no connection is available within `acquireTimeoutMs`
   * @throws {RangeError} when the priority is unknown
   * @throws {Error} when the manager is closed
   * @throws {unknown} the abort reason when `signal` aborts, or the error of `onConnect`
   *
   * @example
   * ```typescript
   * const { connection, release } = await manager.acquire({ priority: "high" });
   * try {
   *   await connection.run("CHECKPOINT");
   * } finally {
   *   release();
   * }
   * ```
   */
  acquire = async (
    options?: DuckdbAcquireOptions
  ): Promise<DuckdbConnectionLease> => {
    const { priority = "normal", signal, isLoading = false } = options ?? {};
    const level = PRIORITY_LEVELS.get(priority);
    if (level === undefined) {
      throw new RangeError(
        `priority must be "low", "normal" or "high", got ${priority}`
      );
    }
    this.#assertOpen();
    signal?.throwIfAborted();
    this.#assertQueueNotFull(isLoading);
    return await this.#withAcquireTimeout(
      [signal, this.#closed.signal],
      async (giveUp) => {
        const releaseSlot = await this.#acquireSlot(level, giveUp, isLoading);
        return await this.#open(
          releaseSlot,
          giveUp,
          isLoading ? level : undefined
        );
      }
    );
  };

  /**
   * Run `fn` with a signal aborted by the first of `signals`, or after
   * `acquireTimeoutMs`.
   *
   * @throws {unknown} the reason of a signal already aborted, or the error of `fn`
   */
  readonly #withAcquireTimeout = async <T>(
    signals: readonly (AbortSignal | undefined)[],
    fn: (signal: AbortSignal) => Promise<T>
  ): Promise<T> => {
    for (const signal of signals) {
      signal?.throwIfAborted();
    }
    // Gives up waiting for a slot, then connecting (`onConnect`)
    const giveUp = new AbortController();
    const onAbort = (event: Event) => {
      giveUp.abort((event.target as AbortSignal).reason);
    };
    for (const signal of signals) {
      signal?.addEventListener("abort", onAbort, { once: true });
    }
    const timer = Number.isFinite(this.#acquireTimeoutMs)
      ? setTimeout(
          () => {
            const { active, waiting } = this.getStats();
            giveUp.abort(
              new DuckdbAcquireTimeoutError(
                `No DuckDB connection available after ${this.#acquireTimeoutMs}ms (${active} in use, ${waiting} waiting)`
              )
            );
          },
          Math.min(this.#acquireTimeoutMs, MAX_TIMER_MS)
        )
      : undefined;
    try {
      return await fn(giveUp.signal);
    } finally {
      clearTimeout(timer);
      for (const signal of signals) {
        signal?.removeEventListener("abort", onAbort);
      }
    }
  };

  /**
   * Refuse the new calls and the waiting ones, and let the running queries,
   * streams and transactions end during a grace period. The remaining ones are
   * then aborted as with a `signal`: "ABORTED" with a `DuckdbManagerClosedError`
   * as `cause`, the transactions are rolled back. The DuckDB instance isn't
   * closed.
   *
   * It never waits much longer than the grace period (up to 500ms for the aborted
   * queries to end), whatever holds a connection: a stream that isn't read, a
   * stuck callback... Their connection is closed. Calling it again returns the
   * end of the first call.
   *
   * @throws {RangeError} when `gracePeriodMs` isn't a finite number, or is negative
   *
   * @example
   * ```typescript
   * process.on("SIGTERM", async () => {
   *   await manager.close();
   *   instance.closeSync();
   * });
   * ```
   */
  close = async (options?: {
    /**
     * Maximum time in milliseconds to wait for the connections in use, `0`
     * aborts their queries right away. Defaults to the `closeGracePeriodMs` of the
     * manager.
     */
    gracePeriodMs?: number;
  }): Promise<void> => {
    const { gracePeriodMs = this.#closeGracePeriodMs } = options ?? {};
    assertNumericDelay("gracePeriodMs", gracePeriodMs, "non-negative finite");
    this.#closing ??= this.#shutdown(gracePeriodMs);
    await this.#closing;
  };

  /**
   * Same as `close()`, for `await using`: what is still running at the end of the
   * block has the `closeGracePeriodMs` of the manager to end, then it's aborted.
   *
   * @example
   * ```typescript
   * using instance = await DuckDBInstance.create("/data/app.duckdb");
   * await using manager = new DuckdbConnectionManager({ instance });
   * const ds = new DuckdbDatasource({ connection: manager });
   *
   * const { data } = await ds.query(sql`SELECT 1 AS id`);
   * // the manager then the instance are closed here, also when it throws
   * ```
   */
  [Symbol.asyncDispose] = async (): Promise<void> => {
    await this.close();
  };

  readonly #shutdown = async (gracePeriodMs: number): Promise<void> => {
    this.#closed.abort(new DuckdbManagerClosedError());
    await this.#waitForIdle(gracePeriodMs);
    if (this.#leased.size === 0) {
      return;
    }
    for (const { closing } of this.#leased.values()) {
      closing.abort(this.#closed.signal.reason);
    }
    await this.#waitForIdle(ABORT_SETTLE_MS);
    // What doesn't end when aborted: a stream not read, a stuck callback...
    for (const [connection, { release }] of this.#leased) {
      connection.interrupt();
      release();
    }
    // the slots just released are counted by the queue a bit later
    await this.#waitForIdle(ABORT_SETTLE_MS);
  };

  /**
   * Wait for all the connections to be released, up to `maxMs`.
   */
  readonly #waitForIdle = async (maxMs: number): Promise<void> => {
    const { promise, resolve } = Promise.withResolvers<undefined>();
    const timer = setTimeout(resolve, Math.min(maxMs, MAX_TIMER_MS), undefined);
    const idle = async () => {
      // a loading connection goes to the other queue
      await this.#loadingQueue.onIdle();
      await this.#queue.onIdle();
    };
    await Promise.race([idle(), promise]);
    clearTimeout(timer);
  };

  /**
   * @throws {Error} when the manager is closed
   */
  readonly #assertOpen = (): void => {
    if (this.#closing !== undefined) {
      throw new DuckdbManagerClosedError();
    }
  };

  /**
   * Nothing is awaited until the call is in the queue: the limit is exact for
   * the calls of a same tick.
   *
   * @throws {DuckdbQueueFullError} when there is no free slot, and no place left to wait for one
   */
  readonly #assertQueueNotFull = (isLoading: boolean): void => {
    const waiting = this.#queue.size + this.#loadingQueue.size;
    const loading = this.#loadingSlotsInUse - this.#takingTurn;
    // a loading call needs one of the `maxConnections` later: it has its place
    const isFull =
      this.#slotsInUse + loading + waiting >=
      this.#maxConnections + this.#maxQueueSize;
    const isLoadingFull =
      isLoading &&
      this.#loadingSlotsInUse + this.#loadingQueue.size >=
        this.#maxLoadingConnections + this.#maxQueueSize;
    if (isFull || isLoadingFull) {
      throw new DuckdbQueueFullError(
        `The queue of the DuckdbConnectionManager is full (${this.#slotsInUse} in use, ${loading} loading, ${waiting} waiting)`
      );
    }
  };

  /**
   * Open the connection of the slot held by the caller.
   *
   * @throws {unknown} when connecting or `onConnect` fails, or it was aborted or closed meanwhile (the slot is released)
   */
  readonly #open = async (
    slot: () => void,
    signal: AbortSignal,
    /** The priority to wait for its turn, when it's a loading connection. */
    loadingLevel: number | undefined
  ): Promise<DuckdbConnectionLease> => {
    let releaseSlot = slot;
    const connection = await this.#connect(releaseSlot, signal);
    const closing = new AbortController();
    let released = false;
    let forced: NodeJS.Timeout | undefined;
    let leaveQueue: (() => void) | undefined;
    const watching: { stop?: () => void } = {};
    // Once: `close()` might have done it already. A transaction left open is
    // rolled back.
    const release = () => {
      if (released) {
        return;
      }
      released = true;
      leaveQueue?.();
      watching.stop?.();
      clearTimeout(forced);
      this.#leased.delete(connection);
      try {
        connection.closeSync();
      } finally {
        releaseSlot();
      }
    };
    this.#leased.set(connection, { closing, release });
    const takeTurn = async (
      level: number,
      turnSignal: AbortSignal | undefined
    ): Promise<void> => {
      // nothing would give the turn back
      if (released) {
        throw new Error("The connection was released");
      }
      const gone = new AbortController();
      let isWaiting = true;
      const endWait = () => {
        this.#takingTurn -= isWaiting ? 1 : 0;
        isWaiting = false;
      };
      leaveQueue = () => {
        // at once, like the slot: the counters stay right
        endWait();
        gone.abort(new Error("The connection was released"));
      };
      const activity = getConnectionActivity(connection);
      // not idle: it has its own timeout
      activity.start();
      this.#takingTurn++;
      try {
        // not refused by a closing manager: the call is already in progress
        const releaseTurn = await this.#withAcquireTimeout(
          [turnSignal, closing.signal, gone.signal],
          async (giveUp) => await this.#acquireSlot(level, giveUp, false)
        );
        // released as it gets its turn
        if (gone.signal.aborted) {
          releaseTurn();
          throw gone.signal.reason;
        }
        releaseSlot();
        releaseSlot = releaseTurn;
      } finally {
        endWait();
        activity.end();
      }
    };
    try {
      setLeaseSignal(connection, closing.signal);
      if (loadingLevel !== undefined) {
        let turn: Promise<void> | undefined;
        setLeaseTurn(connection, async (turnSignal) => {
          turn ??= takeTurn(loadingLevel, turnSignal);
          await turn;
        });
      }
      setConnectionLimits(connection, {
        acquireTimeoutMs: this.#acquireTimeoutMs,
        idleTimeoutMs: this.idleTimeoutMs,
      });
      await this.#setUp(connection, signal);
      signal.throwIfAborted();
    } catch (error) {
      release();
      throw error;
    }
    watching.stop = watchIdle({
      activity: getConnectionActivity(connection),
      idleTimeoutMs: this.idleTimeoutMs,
      onIdle: (error) => {
        // the holder gives it back, unless it's stuck
        forced = setTimeout(release, RELEASE_TIMEOUT_MS);
        forced.unref();
        closing.abort(error);
      },
    });
    return { connection, signal: closing.signal, release };
  };

  /**
   * Connect, without waiting for it once `signal` aborts: a connection opened
   * too late is closed, its slot is released then.
   *
   * @throws {unknown} when connecting fails, or the abort reason (the slot is released)
   */
  readonly #connect = async (
    releaseSlot: () => void,
    signal: AbortSignal
  ): Promise<DuckDBConnection> => {
    const connecting = (async () => {
      signal.throwIfAborted();
      return await this.#instance.connect();
    })();
    const aborted = Promise.withResolvers<undefined>();
    const onAbort = () => {
      aborted.resolve(undefined);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      const connection = await Promise.race([connecting, aborted.promise]);
      signal.throwIfAborted();
      if (connection !== undefined) {
        return connection;
      }
      throw signal.reason;
    } catch (error) {
      void (async () => {
        try {
          const late = await connecting;
          late.closeSync();
        } catch {
          // reported to the caller
        } finally {
          releaseSlot();
        }
      })();
      throw error;
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  };

  /**
   * Run `onConnect`, without waiting for it once `signal` aborts.
   *
   * @throws {unknown} the error of `onConnect`, or the abort reason
   */
  readonly #setUp = async (
    connection: DuckDBConnection,
    signal: AbortSignal
  ): Promise<void> => {
    // it can abort between the end of `#connect()` and this call
    signal.throwIfAborted();
    if (this.#onConnect === undefined) {
      return;
    }
    const aborted = Promise.withResolvers<"aborted">();
    const onAbort = () => {
      aborted.resolve("aborted");
    };
    signal.addEventListener("abort", onAbort, { once: true });
    const setUp = (async () => {
      await this.#onConnect?.(connection);
    })();
    try {
      const outcome = await Promise.race([setUp, aborted.promise]);
      if (outcome !== "aborted") {
        return;
      }
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
    // the connection is closed next: let its query end
    const stopInterrupting = interruptQuery(connection);
    const settled = Promise.withResolvers<undefined>();
    const timer = setTimeout(settled.resolve, ABORT_SETTLE_MS, undefined);
    await Promise.race([Promise.allSettled([setUp]), settled.promise]);
    clearTimeout(timer);
    stopInterrupting();
    throw signal.reason;
  };

  /**
   * Wait for one of the slots, in the order of the scheduling, and return the
   * function to release it.
   *
   * @throws {unknown} the abort reason
   */
  readonly #acquireSlot = async (
    level: number,
    signal: AbortSignal,
    isLoading: boolean
  ): Promise<() => void> => {
    const granted = Promise.withResolvers<() => void>();
    // Only for the wait: p-queue frees the slot of a started job when its
    // signal aborts, while the connection is still in use
    const waiting = new AbortController();
    const onAbort = () => {
      waiting.abort(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    const holdSlot = async () => {
      signal.removeEventListener("abort", onAbort);
      this.#countSlot(isLoading, 1);
      const held = Promise.withResolvers<undefined>();
      granted.resolve(() => {
        this.#countSlot(isLoading, -1);
        held.resolve(undefined);
      });
      await held.promise;
    };
    const queue = isLoading ? this.#loadingQueue : this.#queue;
    const job = queue.add(holdSlot, {
      priority: this.#scheduling === "fifo" ? 0 : level,
      signal: waiting.signal,
    });
    // the job rejects when it gives up waiting, and ends after `granted`
    return await Promise.race([
      granted.promise,
      job.then(() => granted.promise),
    ]);
  };
}

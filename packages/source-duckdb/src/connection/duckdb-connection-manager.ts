import type { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import PQueue from "p-queue";

import { setLeaseSignal } from "../internal/connection-lock.ts";
import { interruptQuery } from "../internal/interrupt-query.ts";
import type {
  DuckdbAcquireOptions,
  DuckdbConnectionLease,
  DuckdbConnectionProvider,
  DuckdbPriority,
} from "./duckdb-connection-provider.ts";

const DEFAULT_MAX_CONNECTIONS = 4;
const DEFAULT_ACQUIRE_TIMEOUT_MS = 30_000;
const DEFAULT_CLOSE_GRACE_PERIOD_MS = 5000;
/** Time for the aborted queries to end, before closing their connection. */
const ABORT_SETTLE_MS = 250;
/** For p-queue, the highest first. */
const PRIORITY_LEVELS: ReadonlyMap<DuckdbPriority, number> = new Map([
  ["low", -1],
  ["normal", 0],
  ["high", 1],
]);
/** Longest delay of a timer, a longer one would fire immediately. */
const MAX_TIMER_MS = 2_147_483_647;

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
   * @default 4
   */
  maxConnections?: number;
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
   * @default 30_000
   */
  acquireTimeoutMs?: number;
  /**
   * Default grace period of `close()` in milliseconds: the maximum time to wait
   * for the connections in use before aborting their queries, `0` aborts them
   * right away.
   * @default 5_000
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
 * No connection was available in time. `query()` returns it as the `cause` of
 * its "QUERY_FAILED" error.
 */
export class DuckdbAcquireTimeoutError extends Error {
  override readonly name = "DuckdbAcquireTimeoutError";
}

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
 * Check a delay option.
 *
 * @throws {RangeError} when it isn't a positive number (or `Infinity`)
 */
const assertDelay = (name: string, value: number): void => {
  if (!(value > 0)) {
    throw new RangeError(
      `${name} must be a positive number or Infinity, got ${value}`
    );
  }
};

/**
 * Check a grace period: no `Infinity`, it could wait forever.
 *
 * @throws {RangeError} when it isn't a finite number, or is negative
 */
const assertGracePeriod = (name: string, value: number): void => {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(
      `${name} must be a non-negative finite number, got ${value}`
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
 * runs them one at a time, and an abort interrupts them all.
 *
 * Tables, attached databases and global settings are shared, as they belong to
 * the instance.
 *
 * @example
 * ```typescript
 * import { DuckDBInstance } from "@duckdb/node-api";
 * import {
 *   DuckdbConnectionManager,
 *   DuckdbDatasource,
 * } from "@flowblade/source-duckdb";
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
  readonly #scheduling: "priority" | "fifo";
  readonly #acquireTimeoutMs: number;
  readonly #closeGracePeriodMs: number;
  readonly #onConnect: DuckdbConnectionManagerParams["onConnect"];
  /** One job per connection in use, pending until its release. */
  readonly #queue: PQueue;
  /** The connections in use, with what aborts their queries. */
  readonly #leased = new Map<DuckDBConnection, AbortController>();
  /** Aborted on close, to reject the waiting calls. */
  readonly #closed = new AbortController();
  #closing: Promise<void> | undefined;

  /**
   * @throws {RangeError} when `maxConnections` isn't a positive integer, `acquireTimeoutMs` a positive number, or `closeGracePeriodMs` a non-negative finite number
   */
  constructor(params: DuckdbConnectionManagerParams) {
    const {
      instance,
      maxConnections = DEFAULT_MAX_CONNECTIONS,
      scheduling = "priority",
      acquireTimeoutMs = DEFAULT_ACQUIRE_TIMEOUT_MS,
      closeGracePeriodMs = DEFAULT_CLOSE_GRACE_PERIOD_MS,
      onConnect,
    } = params;
    if (!Number.isSafeInteger(maxConnections) || maxConnections < 1) {
      throw new RangeError(
        `maxConnections must be a positive integer, got ${maxConnections}`
      );
    }
    assertDelay("acquireTimeoutMs", acquireTimeoutMs);
    assertGracePeriod("closeGracePeriodMs", closeGracePeriodMs);
    this.#instance = instance;
    this.#maxConnections = maxConnections;
    this.#queue = new PQueue({ concurrency: maxConnections });
    this.#scheduling = scheduling;
    this.#acquireTimeoutMs = acquireTimeoutMs;
    this.#closeGracePeriodMs = closeGracePeriodMs;
    this.#onConnect = onConnect;
  }

  /**
   * The connections in use and the calls waiting for one, ie: for monitoring.
   */
  getStats = (): {
    active: number;
    waiting: number;
    maxConnections: number;
  } => {
    return {
      active: this.#queue.pending,
      waiting: this.#queue.size,
      maxConnections: this.#maxConnections,
    };
  };

  /**
   * Get a connection, waiting for one when they are all in use. The
   * datasource does it for you, prefer `ds.withConnection()`: a connection
   * not released is lost.
   *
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
    const { priority = "normal", signal } = options ?? {};
    const level = PRIORITY_LEVELS.get(priority);
    if (level === undefined) {
      throw new RangeError(
        `priority must be "low", "normal" or "high", got ${priority}`
      );
    }
    this.#assertOpen();
    signal?.throwIfAborted();
    // Gives up waiting for a slot, then connecting (`onConnect`)
    const giveUp = new AbortController();
    const onAbort = () => {
      giveUp.abort(signal?.reason);
    };
    const onClose = () => {
      giveUp.abort(this.#closed.signal.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    this.#closed.signal.addEventListener("abort", onClose, { once: true });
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
      const releaseSlot = await this.#acquireSlot(level, giveUp.signal);
      return await this.#open(releaseSlot, giveUp.signal);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      this.#closed.signal.removeEventListener("abort", onClose);
    }
  };

  /**
   * Refuse the new calls and the waiting ones, and let the running queries,
   * streams and transactions end during a grace period. The remaining ones are
   * then aborted as with a `signal`: "ABORTED" with a `DuckdbManagerClosedError`
   * as `cause`, the transactions are rolled back. The DuckDB instance isn't
   * closed.
   *
   * It never waits much longer than the grace period (250ms for the aborted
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
    assertGracePeriod("gracePeriodMs", gracePeriodMs);
    this.#closing ??= this.#shutdown(gracePeriodMs);
    await this.#closing;
  };

  readonly #shutdown = async (gracePeriodMs: number): Promise<void> => {
    this.#closed.abort(new DuckdbManagerClosedError());
    await this.#waitForIdle(gracePeriodMs);
    if (this.#leased.size === 0) {
      return;
    }
    for (const controller of this.#leased.values()) {
      controller.abort(this.#closed.signal.reason);
    }
    await this.#waitForIdle(ABORT_SETTLE_MS);
    // What doesn't end when aborted: a stream not read, a stuck callback...
    for (const connection of this.#leased.keys()) {
      connection.interrupt();
      this.#closeConnection(connection);
    }
  };

  /**
   * Wait for all the connections to be released, up to `maxMs`.
   */
  readonly #waitForIdle = async (maxMs: number): Promise<void> => {
    const { promise, resolve } = Promise.withResolvers<undefined>();
    const timer = setTimeout(resolve, Math.min(maxMs, MAX_TIMER_MS), undefined);
    await Promise.race([this.#queue.onIdle(), promise]);
    clearTimeout(timer);
  };

  /**
   * Close a connection once: `close()` might have done it already. A
   * transaction left open is rolled back.
   */
  readonly #closeConnection = (connection: DuckDBConnection): void => {
    if (this.#leased.delete(connection)) {
      connection.closeSync();
    }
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
   * Open the connection of the slot held by the caller.
   *
   * @throws {unknown} when connecting or `onConnect` fails, or it was aborted or closed meanwhile (the slot is released)
   */
  readonly #open = async (
    releaseSlot: () => void,
    signal: AbortSignal
  ): Promise<DuckdbConnectionLease> => {
    let connection: DuckDBConnection | undefined;
    const closing = new AbortController();
    try {
      connection = await this.#instance.connect();
      this.#leased.set(connection, closing);
      setLeaseSignal(connection, closing.signal);
      await this.#setUp(connection, signal);
      signal.throwIfAborted();
    } catch (error) {
      try {
        if (connection !== undefined) {
          this.#closeConnection(connection);
        }
      } finally {
        releaseSlot();
      }
      throw error;
    }
    const opened = connection;
    let released = false;
    return {
      connection: opened,
      signal: closing.signal,
      release: () => {
        if (released) {
          return;
        }
        released = true;
        try {
          this.#closeConnection(opened);
        } finally {
          releaseSlot();
        }
      },
    };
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
    signal: AbortSignal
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
      const held = Promise.withResolvers<undefined>();
      granted.resolve(() => {
        held.resolve(undefined);
      });
      await held.promise;
    };
    const job = this.#queue.add(holdSlot, {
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

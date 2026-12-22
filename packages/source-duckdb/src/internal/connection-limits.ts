import type { DuckDBConnection } from "@duckdb/node-api";

import { DuckdbIdleTimeoutError } from "../connection/duckdb-timeout-errors.ts";

/** Longest delay of a timer, a longer one would fire immediately. */
export const MAX_TIMER_MS = 2_147_483_647;

/** What still uses a connection at its release, without running anything. */
export const RELEASE_TIMEOUT_MS = 5000;

/**
 * Check a delay option.
 *
 * @throws {RangeError} when it isn't a positive number (or `Infinity`)
 */
export const assertDelay = (name: string, value: number): void => {
  if (!(value > 0)) {
    throw new RangeError(
      `${name} must be a positive number or Infinity, got ${value}`
    );
  }
};

export type ConnectionLimits = {
  /** Maximum wait for something that isn't running a query. */
  readonly acquireTimeoutMs: number;
  /**
   * Maximum time to hold a connection without running anything. Never applies to
   * a running query, nor to a free connection.
   */
  readonly idleTimeoutMs: number;
};

export const DEFAULT_LIMITS: ConnectionLimits = {
  acquireTimeoutMs: 30_000,
  idleTimeoutMs: 2 * 3_600_000,
};

const connectionLimits = new WeakMap<DuckDBConnection, ConnectionLimits>();

/**
 * The limits belong to the connection, like its lock: the same ones for all the
 * datasources and libraries using it.
 *
 * @internal
 */
export const getConnectionLimits = (
  connection: DuckDBConnection
): ConnectionLimits => connectionLimits.get(connection) ?? DEFAULT_LIMITS;

/**
 * Change the limits of a connection, the undefined ones are kept.
 *
 * @throws {RangeError} when a limit isn't a positive number (or `Infinity`)
 *
 * @internal
 */
export const setConnectionLimits = (
  connection: DuckDBConnection,
  limits: { [K in keyof ConnectionLimits]: number | undefined }
): void => {
  const current = getConnectionLimits(connection);
  const {
    acquireTimeoutMs = current.acquireTimeoutMs,
    idleTimeoutMs = current.idleTimeoutMs,
  } = limits;
  assertDelay("acquireTimeoutMs", acquireTimeoutMs);
  assertDelay("idleTimeoutMs", idleTimeoutMs);
  connectionLimits.set(connection, { acquireTimeoutMs, idleTimeoutMs });
};

/**
 * What runs on a connection, to tell a slow holder from a stuck one.
 *
 * @internal
 */
export class Activity {
  #running = 0;
  #lastMs = performance.now();
  #uses = 0;

  start = (): void => {
    this.#running++;
  };

  end = (): void => {
    this.#running--;
    this.#lastMs = performance.now();
  };

  /**
   * Used without running anything, ie: a row already fetched is read. Called for
   * each row: only counts, `watchIdle()` looks at it.
   */
  markUsed = (): void => {
    this.#uses++;
  };

  getUses = (): number => this.#uses;

  isRunning = (): boolean => this.#running > 0;

  /** Time since something last ran, `0` when something is running. */
  getIdleMs = (): number =>
    this.#running > 0 ? 0 : performance.now() - this.#lastMs;
}

const activities = new WeakMap<DuckDBConnection, Activity>();

/**
 * @internal
 */
export const getConnectionActivity = (
  connection: DuckDBConnection
): Activity => {
  let activity = activities.get(connection);
  if (activity === undefined) {
    activity = new Activity();
    activities.set(connection, activity);
  }
  return activity;
};

/**
 * Call `onIdle` once, when nothing has run for `idleTimeoutMs`. Returns a
 * function to stop watching.
 *
 * @internal
 */
export const watchIdle = (params: {
  activity: Activity;
  idleTimeoutMs: number;
  onIdle: (error: DuckdbIdleTimeoutError) => void;
  /** Let the process exit meanwhile. */
  unref?: boolean;
}): (() => void) => {
  const { activity, idleTimeoutMs, onIdle, unref = true } = params;
  if (idleTimeoutMs === Infinity) {
    return () => undefined;
  }
  let startMs = performance.now();
  let uses = activity.getUses();
  let timer: NodeJS.Timeout;
  const schedule = (delayMs: number) => {
    timer = setTimeout(
      () => {
        if (activity.getUses() !== uses) {
          uses = activity.getUses();
          startMs = performance.now();
        }
        const idleMs = Math.min(
          activity.getIdleMs(),
          performance.now() - startMs
        );
        // a timer can fire a bit too early
        if (activity.isRunning() || idleMs + 1 < idleTimeoutMs) {
          schedule(idleTimeoutMs - idleMs);
          return;
        }
        onIdle(
          new DuckdbIdleTimeoutError(
            `The DuckDB connection was held for ${idleTimeoutMs}ms without running anything`
          )
        );
      },
      Math.min(delayMs, MAX_TIMER_MS)
    );
    if (unref) {
      timer.unref();
    }
  };
  schedule(idleTimeoutMs);
  return () => {
    clearTimeout(timer);
  };
};

/**
 * Wait for a work using the connection. Not forever for a stuck one: for
 * `RELEASE_TIMEOUT_MS` when nothing runs.
 *
 * @returns Whether it has ended.
 *
 * @internal
 */
export const waitWhileRunning = async (
  activity: Activity,
  work: Promise<unknown>
): Promise<boolean> => {
  const { promise: idle, resolve } = Promise.withResolvers<false>();
  const stop = watchIdle({
    activity,
    idleTimeoutMs: RELEASE_TIMEOUT_MS,
    onIdle: () => {
      resolve(false);
    },
    unref: false,
  });
  const ended = async () => {
    await Promise.allSettled([work]);
    return true;
  };
  try {
    return await Promise.race([ended(), idle]);
  } finally {
    stop();
  }
};

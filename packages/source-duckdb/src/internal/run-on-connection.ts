import { AsyncLocalStorage } from "node:async_hooks";

import type { DuckDBConnection } from "@duckdb/node-api";

import { getConnectionActivity } from "./connection-limits.ts";
import {
  addHold,
  getConnectionLock,
  getContextHold,
  SharedExclusiveLock,
} from "./connection-lock.ts";
import { interruptQuery } from "./interrupt-query.ts";

const executionLocks = new WeakMap<DuckDBConnection, SharedExclusiveLock>();

type Execution = { readonly connection: DuckDBConnection; released: boolean };

/** The calls the current async context is run by. */
const executionStorage = new AsyncLocalStorage<readonly Execution[]>();

/**
 * No timeout: it's held by a query, which ends or is interrupted.
 */
const getExecutionLock = (
  connection: DuckDBConnection
): SharedExclusiveLock => {
  let lock = executionLocks.get(connection);
  if (lock === undefined) {
    lock = new SharedExclusiveLock();
    executionLocks.set(connection, lock);
  }
  return lock;
};

/**
 * Run one DuckDB call (a query or the fetch of a chunk), interrupted when
 * `signal` aborts.
 *
 * DuckDB runs one query at a time per connection, and an interrupt hits the
 * one running, whoever sent it. The calls wait for their turn here rather
 * than in DuckDB: an abort only interrupts its own call, and a waiting one is
 * given up right away.
 *
 * `fn` must be a single DuckDB call, never the code of the caller or another
 * `runOnConnection()`: it would wait for itself, it throws instead. Use
 * `withConnectionLock()` to hold the connection for several calls.
 *
 * A call sent directly on the connection is unknown here: it can be
 * interrupted by the abort of a query waiting behind it.
 *
 * @throws {unknown} the error of `fn`, or the abort reason when aborted while waiting
 * @throws {Error} when called in the `fn` of another call on the same connection
 *
 * @example
 * ```typescript
 * import { runOnConnection } from "@flowblade/source-duckdb";
 *
 * const conn = ds.getConnection();
 * await runOnConnection(conn, AbortSignal.timeout(5000), () =>
 *   conn.run("CREATE TABLE product AS SELECT * FROM staging")
 * );
 * ```
 */
export const runOnConnection = async <T>(
  connection: DuckDBConnection,
  signal: AbortSignal | undefined,
  fn: () => Promise<T>
): Promise<T> => {
  const running = executionStorage.getStore();
  if (
    running?.some((e) => e.connection === connection && !e.released) === true
  ) {
    throw new Error(
      "runOnConnection() can't be called in the callback of another one on the same connection, it would wait for itself forever"
    );
  }
  const release = await getExecutionLock(connection).acquireExclusive(signal);
  if (signal?.aborted === true) {
    // aborted since its turn came: no event will follow, `fn` would run to its end
    release();
    throw signal.reason;
  }
  let stopInterrupting: (() => void) | undefined;
  const onAbort = () => {
    stopInterrupting = interruptQuery(connection);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  const execution: Execution = { connection, released: false };
  const activity = getConnectionActivity(connection);
  // of `withConnectionLock()`
  const holderActivity = getContextHold(
    getConnectionLock(connection)
  )?.activity;
  activity.start();
  holderActivity?.start();
  try {
    return await executionStorage.run(addHold(running, execution), fn);
  } finally {
    execution.released = true;
    activity.end();
    holderActivity?.end();
    signal?.removeEventListener("abort", onAbort);
    stopInterrupting?.();
    release();
  }
};

import type { DuckDBConnection } from "@duckdb/node-api";

import { SharedExclusiveLock } from "./connection-lock.ts";
import { interruptQuery } from "./interrupt-query.ts";

const executionLocks = new WeakMap<DuckDBConnection, SharedExclusiveLock>();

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
 * `fn` must only wait for DuckDB, never for the code of the caller.
 *
 * @throws {unknown} the error of `fn`, or the abort reason when aborted while waiting
 *
 * @internal
 */
export const runOnConnection = async <T>(
  connection: DuckDBConnection,
  signal: AbortSignal | undefined,
  fn: () => Promise<T>
): Promise<T> => {
  const release = await getExecutionLock(connection).acquireExclusive(signal);
  let stopInterrupting: (() => void) | undefined;
  const onAbort = () => {
    stopInterrupting = interruptQuery(connection);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await fn();
  } finally {
    signal?.removeEventListener("abort", onAbort);
    stopInterrupting?.();
    release();
  }
};

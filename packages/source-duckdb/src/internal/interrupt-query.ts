import type { DuckDBConnection } from "@duckdb/node-api";

import { getLeaseSignal } from "./connection-lock.ts";

const INTERRUPT_INTERVAL_MS = 10;
const MAX_INTERRUPTS = 20;

/**
 * Interrupt the query running on a connection, returns a function to call once
 * it ended.
 *
 * DuckDB ignores an interrupt received just before it starts to execute the
 * query, which then runs to its end: it's sent again for a short time. Not on a
 * connection that isn't leased from a manager, it's shared: that would interrupt
 * the next queries of the others.
 *
 * @internal
 */
export const interruptQuery = (connection: DuckDBConnection): (() => void) => {
  connection.interrupt();
  if (getLeaseSignal(connection) === undefined) {
    return () => undefined;
  }
  let count = 1;
  const timer = setInterval(() => {
    count++;
    if (count >= MAX_INTERRUPTS) {
      clearInterval(timer);
    }
    try {
      connection.interrupt();
    } catch {
      // closed meanwhile
      clearInterval(timer);
    }
  }, INTERRUPT_INTERVAL_MS);
  return () => {
    clearInterval(timer);
  };
};

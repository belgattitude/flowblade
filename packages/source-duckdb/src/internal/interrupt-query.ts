import type { DuckDBConnection } from "@duckdb/node-api";

const INTERRUPT_INTERVAL_MS = 10;

/**
 * Interrupt the query running on a connection, returns a function to call once
 * it ended.
 *
 * DuckDB ignores an interrupt received just before it starts to execute the
 * query, or while another one is running (ie: sent directly on the
 * connection): it's sent again until the query ends.
 *
 * @internal
 */
export const interruptQuery = (
  connection: DuckDBConnection,
  /** Checked each time, nothing is sent when false. */
  canInterrupt: () => boolean = () => true
): (() => void) => {
  const interrupt = () => {
    if (canInterrupt()) {
      connection.interrupt();
    }
  };
  interrupt();
  const timer = setInterval(() => {
    try {
      interrupt();
    } catch {
      // closed meanwhile
      clearInterval(timer);
    }
  }, INTERRUPT_INTERVAL_MS);
  return () => {
    clearInterval(timer);
  };
};

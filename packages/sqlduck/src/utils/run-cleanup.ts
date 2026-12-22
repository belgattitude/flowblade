import type { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import type { DuckdbDatasource } from "@flowblade/source-duckdb";
import {
  isInConnectionTransaction,
  runOnConnection,
  withConnectionLock,
} from "@flowblade/source-duckdb";

const getConnection = (
  dsDuck: DuckdbDatasource
): DuckDBConnection | undefined => {
  try {
    return dsDuck.getConnection();
  } catch {
    // a datasource of a manager, outside of `withConnection()`
    return undefined;
  }
};

/**
 * Clean up what belongs to the DuckDB instance (tables, attached files), on the
 * connection of the datasource when it has one.
 *
 * Without a usable connection (all the ones of a `DuckdbConnectionManager` are
 * busy, or it's closed), it's done on a connection opened for it: a cleanup
 * never waits for the manager.
 *
 * @throws {unknown} the error of `fn`, or of the connection to the instance
 */
export const runCleanup = async (
  dsDuck: DuckdbDatasource,
  fn: (connection: DuckDBConnection) => Promise<unknown>,
  /** Of the previous queries, when the datasource has no connection now. */
  lastInstance?: DuckDBInstance
): Promise<void> => {
  const current = getConnection(dsDuck);
  if (current !== undefined) {
    try {
      await withConnectionLock(current, () =>
        runOnConnection(current, undefined, () => fn(current))
      );
      return;
    } catch (error) {
      // only this transaction sees what it created
      if (isInConnectionTransaction(current)) {
        throw error;
      }
    }
  }
  const instance = current?.instance ?? lastInstance;
  if (instance === undefined) {
    throw new Error("No DuckDB connection available");
  }
  const connection = await instance.connect();
  try {
    await fn(connection);
  } finally {
    connection.closeSync();
  }
};

import type { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";

/**
 * Run something on a connection opened for it: it doesn't wait for a running
 * query or transaction, and isn't part of the transaction of the caller.
 *
 * @throws {unknown} the error of `fn`, or of the connection to the instance
 */
export const withNewConnection = async <T>(
  instance: DuckDBInstance,
  fn: (connection: DuckDBConnection) => Promise<T>
): Promise<T> => {
  const connection = await instance.connect();
  try {
    return await fn(connection);
  } finally {
    connection.closeSync();
  }
};

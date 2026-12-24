import type { DuckDBConnection } from "@duckdb/node-api";
import type { DuckdbDatasource } from "@flowblade/source-duckdb";
import { isInConnectionTransaction } from "@flowblade/source-duckdb/connection";

/**
 * Whether the call runs in a transaction callback, never without connection: a
 * datasource of a `DuckdbConnectionManager` outside of `withConnection()`.
 */
export const isInTransaction = (
  datasource: Pick<DuckdbDatasource, "getConnection">
): boolean => {
  let connection: DuckDBConnection;
  try {
    connection = datasource.getConnection();
  } catch {
    return false;
  }
  return isInConnectionTransaction(connection);
};

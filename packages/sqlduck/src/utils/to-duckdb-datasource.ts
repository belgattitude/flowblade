import type { DuckDBConnection } from "@duckdb/node-api";
import { DuckdbDatasource } from "@flowblade/source-duckdb";

/**
 * The datasource itself, or one running on the connection.
 */
export const toDuckdbDatasource = (
  duckdb: DuckdbDatasource | DuckDBConnection
): DuckdbDatasource =>
  "withConnection" in duckdb
    ? duckdb
    : new DuckdbDatasource({ connection: duckdb });

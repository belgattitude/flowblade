import type { DuckDBInstance } from "@duckdb/node-api";
import type { DuckdbDatasource } from "@flowblade/source-duckdb";
import { sql } from "@flowblade/sql-tag";
import type { Logger } from "@logtape/logtape";

import { DuckTableLoader } from "../../loader/duck-table-loader.ts";
import { ChunkAppenderStrategy } from "../../loader/strategies/chunk-appender/chunk-appender-strategy.ts";
import type { LoadResult, LoadStrategy } from "../../loader/types.ts";
import { sqlduckDefaultLogtapeLogger } from "../../logger/sqlduck-default-logtape-logger.ts";
import type { Table } from "../../objects/table.ts";
import { createRandomTable } from "../../table/create-random-table.ts";
import { getErrorMessage } from "../../utils/get-error-message.ts";
import { runCleanup } from "../../utils/run-cleanup.ts";
import {
  isDuckdbReservedKeyword,
  isDuckdbValidIdentifier,
} from "../../validation/core/is-duckdb-valid-identifier.ts";
import type { TableSchemaZod } from "../../validation/zod/table-schema-zod.ts";
import type { KyselyQueryWithZodSchema } from "./kysely-query-with-zod-schema.ts";

export type MaterializeKyselyQueryParams = {
  dsDuck: DuckdbDatasource;
  table: KyselyQueryWithZodSchema;
  /**
   * Database where the temporary table is created (e.g. an attached file database).
   * Defaults to the connection's current database.
   */
  database?: string | undefined;
  /**
   * Schema where the temporary table is created (must already exist).
   * Defaults to the connection's current schema.
   */
  schema?: string | undefined;
  /** Stops the Kysely query stream and the load. */
  signal?: AbortSignal | undefined;
  /**
   * How the rows are written into the materialized table. The Kysely query is
   * streamed with the strategy's `chunkSize`.
   * @default new ChunkAppenderStrategy()
   */
  strategy?: LoadStrategy | undefined;
};

/**
 * Return the invalid `database` / `schema` name message, if any. The names
 * are interpolated as-is in the DDL and in the final DROP statement.
 */
export const getInvalidMaterializationTarget = (params: {
  database?: string | undefined;
  schema?: string | undefined;
}): string | null => {
  for (const [kind, name] of [
    ["database", params.database],
    ["schema", params.schema],
  ] as const) {
    if (name !== undefined && !isDuckdbValidIdentifier(name)) {
      return isDuckdbReservedKeyword(name)
        ? `Invalid ${kind} name '${name}', it's a reserved keyword of DuckDB`
        : `Invalid ${kind} name '${name}'`;
    }
  }
  return null;
};

/**
 * Create the (not yet existing) randomly named table a kysely query is
 * materialized into.
 */
export const createMaterializedTable = (params: {
  database?: string | undefined;
  schema?: string | undefined;
}): Table => {
  const { database, schema } = params;
  return createRandomTable({
    prefix: "_materialized",
    ...(database === undefined ? {} : { database }),
    ...(schema === undefined ? {} : { schema }),
  });
};

/**
 * Count the rows in a materialized table.
 *
 * @throws {unknown} If the DuckDB count query fails.
 */
export const countMaterializedTableRows = async (
  dsDuck: DuckdbDatasource,
  table: Table,
  signal: AbortSignal | undefined
): Promise<number> => {
  const { data } = await dsDuck.queryOneOrThrow(
    sql<{ count: number | bigint }>`
      SELECT COUNT(*)::BIGINT AS count
      FROM ${sql.raw(table.getFullName())}
    `,
    // internal query: the default timeout of the datasource isn't for it
    { timeout: Infinity, ...(signal === undefined ? {} : { signal }) }
  );
  return Number(data.count);
};

/**
 * Stream the rows of a kysely query into a duckdb table. Throws when the
 * load fails: the table may then be partially created and must be dropped.
 *
 * @throws {unknown} If the Kysely stream, DuckDB loader or abort signal fails.
 */
export const loadKyselyQueryIntoTable = async (
  params: MaterializeKyselyQueryParams & { materializedTable: Table }
): Promise<LoadResult> => {
  const { dsDuck, table, materializedTable, signal } = params;
  const strategy = params.strategy ?? new ChunkAppenderStrategy();
  return await new DuckTableLoader({
    conn: dsDuck.getConnection(),
    strategy,
  }).load({
    table: materializedTable,
    // Typed after the kysely query, unsupported zod types are rejected
    // when the table is created
    schema: table.getSchema() as TableSchemaZod,
    rows: table.getQuery().stream({ chunkSize: strategy.chunkSize, signal }),
    mode: "create",
    checkpoint: {
      onComplete: materializedTable.databaseName !== undefined,
    },
    signal,
  });
};

/**
 * Drop a materialized table, also when the connections of a
 * `DuckdbConnectionManager` are all busy or closed. A failure is logged, never
 * thrown: it must not hide the query result (or its error).
 *
 * @returns Whether the table is dropped.
 */
export const dropTableQuietly = async (
  dsDuck: DuckdbDatasource,
  table: Table,
  options?: {
    logger?: Logger | undefined;
    /** Where the table is, when the datasource may have no connection. */
    instance?: DuckDBInstance | undefined;
  }
): Promise<boolean> => {
  const { logger = sqlduckDefaultLogtapeLogger, instance } = options ?? {};
  const tableName = table.getFullName();
  try {
    await runCleanup(
      dsDuck,
      // the name is generated by createRandomTable (validated identifier)
      async (conn) => await conn.run(`DROP TABLE IF EXISTS ${tableName}`),
      instance
    );
    return true;
  } catch (error) {
    logger.warn("Could not drop the table '{table}' - {errorMessage}", {
      table: tableName,
      errorMessage: getErrorMessage(error),
    });
    return false;
  }
};

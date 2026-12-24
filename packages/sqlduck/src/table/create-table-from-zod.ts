import type { DuckDBConnection } from "@duckdb/node-api";
import { runOnConnection } from "@flowblade/source-duckdb/connection";
import type { Logger } from "@logtape/logtape";

import { sqlduckDefaultLogtapeLogger } from "../logger/sqlduck-default-logtape-logger.ts";
import { getErrorMessage } from "../utils/get-error-message.ts";
import type { TableSchemaZod } from "../validation/zod/index.ts";
import { getTableCreateFromZod } from "./get-table-create-from-zod.ts";
import type {
  GetTableCreateFromZodParams,
  TableCreateFromZodResult,
} from "./get-table-create-from-zod.ts";

/**
 * Generate the DDL of a table from a zod schema and run it on the connection.
 *
 * @throws {TypeError} when the schema has no property
 * @throws {Error} when a column type can't be inferred or is invalid (see `getTableCreateFromZod`)
 * @throws {Error} when DuckDB fails to run the generated DDL (ie: table already exists)
 */
export const createTableFromZod = async <TSchema extends TableSchemaZod>(
  params: {
    conn: DuckDBConnection;
    logger?: Logger;
    /** Interrupts the creation of the table when aborted. */
    signal?: AbortSignal | undefined;
  } & GetTableCreateFromZodParams<TSchema>
): Promise<TableCreateFromZodResult<TSchema>> => {
  const {
    conn,
    table,
    schema,
    options,
    logger = sqlduckDefaultLogtapeLogger,
  } = params;
  const { ddl, columnTypes } = getTableCreateFromZod({
    table,
    schema,
    options,
  });

  const tableFullName = table.getFullName();
  logger.debug("Generate DDL for table '{table}'", {
    table: tableFullName,
    ddl,
  });

  try {
    await runOnConnection(conn, params.signal, () => conn.run(ddl));
    logger.info("Table '{table}' successfully created", {
      table: tableFullName,
      ddl,
    });
  } catch (error) {
    const errorMessage = getErrorMessage(error);
    logger.error("Failed to create table '{table}': {errorMessage}", {
      table: tableFullName,
      ddl,
      errorMessage,
    });

    throw new Error(
      `Failed to create table '${tableFullName}': ${errorMessage}`,
      {
        cause: error,
      }
    );
  }
  return { ddl, columnTypes };
};

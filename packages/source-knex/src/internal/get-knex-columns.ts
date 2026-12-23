import type { DriverColumns, SqlDatabase } from "@flowblade/core/datasource";
import type { Knex } from "knex";

/** The query sent by Knex, which keeps the response of the driver on it. */
export type SentKnexQuery = Knex.Sql & { response?: unknown };

type ColumnsOf<TDatabase extends DriverColumns["database"]> = Extract<
  DriverColumns,
  { database: TDatabase }
>["columns"];

/**
 * The columns of a result, from the response of the driver kept by Knex:
 *
 * - pg: `{ rows, fields }`
 * - mysql2: `[rows, fields]`
 * - tedious: the rows, as arrays of `{ metadata, value }`. An empty result has
 *   no columns.
 *
 * @internal
 */
export const getKnexColumns = (
  database: SqlDatabase | undefined,
  response: unknown
): DriverColumns | undefined => {
  if (typeof response !== "object" || response === null) {
    return undefined;
  }
  if (database === "postgres" && "fields" in response) {
    return Array.isArray(response.fields)
      ? { database, columns: response.fields as ColumnsOf<"postgres"> }
      : undefined;
  }
  if (!Array.isArray(response)) {
    return undefined;
  }
  if (database === "mysql") {
    const fields: unknown = response[1];
    return Array.isArray(fields)
      ? { database, columns: fields as ColumnsOf<"mysql"> }
      : undefined;
  }
  const row: unknown = response[0];
  return database === "mssql" && Array.isArray(row)
    ? {
        database,
        columns: (row as { metadata: ColumnsOf<"mssql">[number] }[]).map(
          ({ metadata }) => metadata
        ),
      }
    : undefined;
};

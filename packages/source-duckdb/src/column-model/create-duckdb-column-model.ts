import type { DuckDBType } from "@duckdb/node-api";
import { type QColumn, QColumnModel } from "@flowblade/core";

import { duckdbTypeToColumnType } from "./duckdb-column-type.ts";

/**
 * Create a `QColumnModel` from the names and types of the columns of a
 * DuckDB result or prepared statement, in order. Each column keeps what
 * DuckDB reported in its `source` (SQL type and type id). DuckDB doesn't
 * report whether a column can be null for a result or a prepared statement:
 * pass `nullable` when you know it.
 *
 * @example
 * ```typescript
 * const result = await connection.runAndReadAll("SELECT 1 AS id, 'a' AS name");
 * const model = createDuckdbColumnModel({
 *   names: result.deduplicatedColumnNames(),
 *   types: result.columnTypes(),
 * });
 * model.getColumn("name")?.type; // { kind: "string" }
 * ```
 */
export const createDuckdbColumnModel = ({
  names,
  types,
  nullable,
}: {
  names: readonly string[];
  types: readonly DuckDBType[];
  /**
   * Whether each column can be null, in order, when known (see
   * `DuckdbDatasource.getColumnModel()`): `nullable` is left unset otherwise.
   */
  nullable?: readonly (boolean | undefined)[] | undefined;
}): QColumnModel => {
  if (names.length !== types.length) {
    throw new Error(
      `Expected ${types.length} column names, received ${names.length}`
    );
  }
  const columnsById = new Map<string, QColumn>();
  for (const [index, type] of types.entries()) {
    const id = names[index];
    if (id === undefined) {
      throw new Error(`Missing column name at index ${index}`);
    }
    columnsById.set(id, {
      id,
      type: duckdbTypeToColumnType(type),
      ...(nullable?.[index] === undefined ? {} : { nullable: nullable[index] }),
      source: { sqlType: type.alias ?? String(type), typeId: type.typeId },
    });
  }
  return new QColumnModel({ columns: [...columnsById.values()] });
};

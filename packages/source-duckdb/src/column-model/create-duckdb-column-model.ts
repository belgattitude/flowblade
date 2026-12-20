import type { DuckDBType } from "@duckdb/node-api";
import { type QColumn, QColumnModel } from "@flowblade/core";

import { duckdbTypeToColumnType } from "./duckdb-column-type.ts";

/**
 * Create a `QColumnModel` from the names and types of the columns of a
 * DuckDB result or prepared statement, in order. Each column keeps what
 * DuckDB reported in its `source` (SQL type and type id).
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
}: {
  names: readonly string[];
  types: readonly DuckDBType[];
}): QColumnModel => {
  const columns: QColumn[] = [];
  for (const [index, type] of types.entries()) {
    columns.push({
      id: names[index] ?? `column_${index}`,
      type: duckdbTypeToColumnType(type),
      source: { sqlType: String(type), typeId: type.typeId },
    });
  }
  return new QColumnModel({ columns });
};

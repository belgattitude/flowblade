import type { DuckDBType } from "@duckdb/node-api";
import type { QColumnModel } from "@flowblade/core";

import { createDuckdbColumnModel } from "../column-model/create-duckdb-column-model.ts";

type ColumnsSource = {
  deduplicatedColumnNames: () => string[];
  columnTypes: () => DuckDBType[];
};

/**
 * Build the column model for a DuckDB result, including results with no rows.
 * The names match the row objects: DuckDB deduplicates duplicate names (eg:
 * "a", "a:1"). Result nullability is unknown.
 *
 * @internal
 */
export const getResultColumnModel = (result: ColumnsSource): QColumnModel =>
  createDuckdbColumnModel({
    names: result.deduplicatedColumnNames(),
    types: result.columnTypes(),
  });

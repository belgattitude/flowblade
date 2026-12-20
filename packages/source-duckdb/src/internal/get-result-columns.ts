import type { DuckDBType } from "@duckdb/node-api";
import type { QColumnModel } from "@flowblade/core";

import { createDuckdbColumnModel } from "../column-model/create-duckdb-column-model.ts";
import { rowsOmitProtoKey } from "./rows-omit-proto-key.ts";

type ColumnsSource = {
  deduplicatedColumnNames: () => string[];
  columnTypes: () => DuckDBType[];
};

/**
 * Build the column model for a DuckDB result, including results with no rows.
 * The names match the row objects: DuckDB deduplicates duplicate names (eg:
 * "a", "a:1"). A `__proto__` column is left out when the runtime doesn't
 * create it in the rows (Node, Bun). Result nullability is unknown.
 *
 * @internal
 */
export const getResultColumnModel = (result: ColumnsSource): QColumnModel => {
  const names = result.deduplicatedColumnNames();
  const types = result.columnTypes();
  if (names.length !== types.length) {
    throw new Error(
      `Expected ${types.length} column names, received ${names.length}`
    );
  }
  const resultNames: string[] = [];
  const resultTypes: DuckDBType[] = [];
  for (const [index, name] of names.entries()) {
    if (rowsOmitProtoKey && name === "__proto__") {
      continue;
    }
    const type = types[index];
    if (type === undefined) {
      throw new Error(`Missing DuckDB type at index ${index}`);
    }
    resultNames.push(name);
    resultTypes.push(type);
  }

  return createDuckdbColumnModel({
    names: resultNames,
    types: resultTypes,
  });
};

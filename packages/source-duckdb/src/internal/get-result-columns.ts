import type { QMetaSqlColumn } from "@flowblade/core";

type ColumnsSource = {
  deduplicatedColumnNames: () => string[];
  columnTypes: () => { toString: () => string }[];
};

/**
 * The columns (name and SQL type) of a DuckDB result, in order, also for a
 * result without rows. The names are the ones of the row objects: duplicates
 * are deduplicated by DuckDB (ie: "a", "a:1").
 *
 * @internal
 */
export const getResultColumns = (result: ColumnsSource): QMetaSqlColumn[] => {
  const types = result.columnTypes();
  return result.deduplicatedColumnNames().map((name, index) => {
    return { name, type: String(types[index]) };
  });
};

import type { QMetaSqlColumn } from "@flowblade/core";

type ColumnsSource = {
  deduplicatedColumnNames: () => string[];
  columnTypes: () => { typeId: number; toString: () => string }[];
};

/**
 * The columns (name, SQL type and DuckDB type id) of a DuckDB result, in
 * order, also for a result without rows. The names are the ones of the row
 * objects: duplicates are deduplicated by DuckDB (ie: "a", "a:1"). The type
 * is a string (ie: "DECIMAL(10,2)"), never a driver object: the meta stays
 * serializable.
 *
 * @internal
 */
export const getResultColumns = (result: ColumnsSource): QMetaSqlColumn[] => {
  const types = result.columnTypes();
  return result.deduplicatedColumnNames().map((name, index) => {
    const type = types[index];
    return { name, type: String(type), typeId: type?.typeId };
  });
};

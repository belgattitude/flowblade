---
"@flowblade/core": minor
"@flowblade/source-duckdb": minor
---

The sql span of the result meta can hold the `columns` of the result (`QMetaSqlColumn`: `name`, SQL `type` as a string and optional driver `typeId`, ie: `{ name: "id", type: "INTEGER", typeId: 4 }`). `DuckdbDatasource` sets it for `query()` (also when the query returns no row) and `stream()`, from the DuckDB result, using the same names as the row objects (duplicates are deduplicated, ie: "a", "a:1"). `typeId` is the `DuckDBTypeId` of the column. Optional: the other datasources don't set `columns`.

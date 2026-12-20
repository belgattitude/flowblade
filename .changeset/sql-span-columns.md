---
"@flowblade/core": minor
"@flowblade/source-duckdb": minor
---

The sql span of the result meta can hold the `columns` of the result (`QMetaSqlColumn`: `name` and SQL `type`, ie: `{ name: "id", type: "INTEGER" }`). `DuckdbDatasource` sets it for `query()` (also when the query returns no row) and `stream()`, from the DuckDB result, using the same names as the row objects (duplicates are deduplicated, ie: "a", "a:1"). Optional: the other datasources don't set it.

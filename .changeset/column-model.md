---
"@flowblade/core": minor
"@flowblade/source-duckdb": minor
---

New `QColumnModel` in `@flowblade/core`: an immutable, ordered description of the columns of a query, shared by the consumers (a data grid, a schema validation...). A `QColumn` has an `id`, a `type` (`QColumnType`: string, number, boolean, bigint, decimal, date, time, datetime, interval, uuid, binary, json, enum, array, object, map, union, unknown, as delivered by the datasources, `getColumnJsType()` gives the JavaScript type), `nullable`, and presentation properties (`label`, `description`, `sortable`, `filterable`, `hidden`, `width`, `minWidth`, `maxWidth`, `align`, `meta`). The model offers `getColumn()`, `pick()`, `omit()` and `with()` to override properties. The previous `QColumnModel` was unused and not exported.

`@flowblade/source-duckdb`: `DuckdbDatasource.getColumnModel(query)` describes the columns of a query without running it (the query is prepared and described): name, type and `nullable` of each column (from DuckDB `DESCRIBE`, an extra statement: `includeNullable: false` skips it; all the columns of a query with an outer join are reported nullable, `DESCRIBE` can't tell which ones are), plus `createDuckdbColumnModel()` and `duckdbTypeToColumnType()` to map DuckDB types (nested ones included) to `QColumnType`.

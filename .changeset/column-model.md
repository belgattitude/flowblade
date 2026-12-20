---
"@flowblade/core": minor
"@flowblade/source-duckdb": minor
---

New `QColumnModel` in `@flowblade/core`: an immutable, ordered description of the columns of a query, shared by the consumers (a data grid, a schema validation, an OpenAPI document...). The previous `QColumnModel` was unused and not exported.

- A `QColumn` has an `id`, a `type` (`QColumnType`: string, number, boolean, bigint, decimal, date, time, datetime, interval, uuid, binary, json, enum, array, object, map, union, unknown), `nullable` (`undefined` when unknown), `source` (SQL type and type id), `meta` and the presentation hints grouped in `display` (`label`, `description`, `sortable`, `filterable`, `hidden`, `width`, `minWidth`, `maxWidth`, `align`).
- The `type` says what the values are, `as` (and `format`) how they are represented once delivered (a datetime as a string, a `Date` or a number, a bigint as a string or a bigint...). `getColumnJsType()` follows it and `withRepresentations()` replaces it for the whole model, nested types included.
- `QColumnModel.from()` creates a model with string shorthands for the simple types, `getColumn()`, `pick()`, `omit()` and `with()` (the `display` patches are merged) return what you expect. Columns are copied and deeply frozen, and exposed with deeply readonly types (`QReadonlyColumn`).
- `QMeta.columnModel` (also the `columnModel` constructor param, `withColumnModel()` and `QMetaJsonifiable.columnModel`) holds the result columns as a `QColumnModel`. `QResult.map()` clears it, pass a replacement model as its second argument. `QMeta.withSpan()` now keeps the name. `QMetaSqlSpan.columns` and `QMetaSqlColumn` are deprecated, and the `cm` constructor param is a deprecated alias of `columnModel`.

`@flowblade/source-duckdb`:

- `DuckdbDatasource.query()` (and the methods running it) sets `meta.columnModel` from the result, also when there is no row. The new `includeColumns` option (default `true`), per query or in `defaultOptions.query`, skips it. `stream()` doesn't return a `QMeta`, it has no result model. Types `DuckdbQueryOptions` and `DuckdbDatasourceDefaultOptions` are exported.
- `DuckdbDatasource.getColumnModel(query)` describes the columns of a query without reading rows (the query is prepared, and a `SELECT` is also described to infer `nullable`: `true` when DuckDB says so, or for a query with an outer join, otherwise unknown, `includeNullable: false` skips the extra statement).
- `getColumnModel()` is tracked in a transaction like a query, resolves the type of a bound parameter used as a column (keeping the names of the query, from one `DESCRIBE`, and a `;` before a trailing comment is handled), never generates a duplicate column id and checks the abort signal before returning.
- `createDuckdbColumnModel()` and `duckdbTypeToColumnType()` map DuckDB types (nested ones included) to `QColumnType`: dates, times and datetimes are strings in the `duckdb` format, FLOAT and DOUBLE are `number` with `nonFinite: "string"`, a tuple is `unknown`.

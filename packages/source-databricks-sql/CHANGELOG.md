# @flowblade/source-databricks-sql

## 0.3.2

### Patch Changes

- Updated dependencies [[`8170e97`](https://github.com/belgattitude/flowblade/commit/8170e9763ca01c937e5990091b902fda6a02a9ad)]:
  - @flowblade/sql-tag@0.8.0

## 0.3.1

### Patch Changes

- Updated dependencies [[`412bec1`](https://github.com/belgattitude/flowblade/commit/412bec158dac972fc2100756b85fc4ebf4b41624)]:
  - @flowblade/core@0.15.0

## 0.3.0

### Minor Changes

- [#1613](https://github.com/belgattitude/flowblade/pull/1613) [`b6ac557`](https://github.com/belgattitude/flowblade/commit/b6ac5573843ca05f688d723130d87e55af0b6380) Thanks [@belgattitude](https://github.com/belgattitude)! - feat(sql-tag): own fragment builder without `sql-template-tag`, `compile()` and new helpers
  
  `@flowblade/sql-tag` has no dependency any more. `sql`, `join`, `bulk`, `if`, `raw`, `empty`, and the `.sql`, `.text`, `.statement` and `.values` properties give the same output as before.
  
  New:
  
  - `query.compile({ dialect })` gives `{ sql, values }` with the placeholders and the quotes of `databricks`, `duckdb`, `mysql`, `oracle`, `postgres`, `snowflake`, `sqlite` or `sqlserver`.
  - `sql.identifier("main", "users")`: a name of 1 to 3 parts (or an array of them), quoted when the query is compiled.
  - `sql.and([...])` and `sql.or([...])`: combine filters, the absent ones are skipped. `sql.where([...])` writes the WHERE clause too, or nothing without filter.
  - `sql.number(10)`: write a number where the database refuses a parameter, safer than `sql.raw`.
  - `sql.groupBy([...])` and `sql.orderBy([...])`: nothing is written without item. `sql.orderBy(items, allowed)` sorts by the columns chosen by a user, among the allowed ones.
  - `sql.in(column, values)` and `sql.notIn(column, values)`: an empty list matches no row, or every row.
  - `sql.like({ contains })`, `startsWith` or `endsWith`, with `ignoreCase`: search a text literally, its wildcards are escaped.
  - `sql.insert(rows, columns)` and `sql.set(row, columns)`: INSERT and UPDATE from objects.
  
  The datasources, the sqlduck exports and `sql-tag-format` compile the query for their database, so these helpers work everywhere.
  
  Fixed: `sql.bulk` inlines the fragments created by another copy of the library, they were bound as parameters.
  
  Breaking, see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/sql-tag/UPGRADE.md#unreleased):
  
  - Upgrade the Flowblade packages together: the fragments of an older `@flowblade/sql-tag` are bound as parameters.
  - Fragments created with `sql-template-tag` are bound as parameters too, use the helpers of `sql`.
  - `SqlTag` isn't the `Sql` class of `sql-template-tag` any more: no `instanceof Sql`, `.strings` or `.inspect()`. `{ ...query }` has no `sql`, `values` or `compile()`, and `JSON.stringify(query)` is `{}`: use the result of `compile()`.
  - `query.values` is a new array on each access, changing it doesn't change the query.
  - A function, a symbol or an array of fragments (use `sql.join`) as a value, and `sql` called as a function with a string or a plain array, throw.
  - `QueryExporter` (sqlduck) only accepts a query of the `sql` tag, not an object with `text` and `values`.
  
  The bundle of `sql-tag` grows from about 0.9 kB to 2.3 kB (compressed), and the ones of the datasources that re-export `sql` by as much.

### Patch Changes

- Updated dependencies [[`b6ac557`](https://github.com/belgattitude/flowblade/commit/b6ac5573843ca05f688d723130d87e55af0b6380)]:
  - @flowblade/sql-tag@0.7.0

## 0.2.0

### Minor Changes

- [#1602](https://github.com/belgattitude/flowblade/pull/1602) [`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869) Thanks [@belgattitude](https://github.com/belgattitude)! - Raise the minimum supported Node.js version to 22.23 (`engines.node` is now `>=22.23.0`, it was `>=22.18.0`). Node 24 and 26 are unaffected. No API change.

### Patch Changes

- Updated dependencies [[`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869)]:
  - @flowblade/core@0.14.0
  - @flowblade/sql-tag@0.6.0

## 0.1.0

### Minor Changes

- [#1598](https://github.com/belgattitude/flowblade/pull/1598) [`795e08c`](https://github.com/belgattitude/flowblade/commit/795e08c83fe96aa0f45c856556785d19bfb0569d) Thanks [@belgattitude](https://github.com/belgattitude)! - New `@flowblade/source-databricks-sql` package: a Databricks SQL datasource built on `@databricks/sql`. Run statements from the `sql` tag (values are sent as positional parameters), get a `QResult` (`query`, `queryOne`) or throw (`queryOrThrow`, `queryOneOrThrow`), stream rows by chunks, and cancel running statements with an `AbortSignal`. Transactions aren't supported by the driver.

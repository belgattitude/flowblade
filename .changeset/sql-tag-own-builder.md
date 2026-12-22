---
"@flowblade/sql-tag": minor
"@flowblade/sql-tag-format": minor
"@flowblade/source-duckdb": minor
"@flowblade/source-databricks-sql": minor
"@flowblade/sqlduck": minor
---

feat(sql-tag): own fragment builder without `sql-template-tag`, `compile()` and new helpers

`@flowblade/sql-tag` has no dependency any more. `sql`, `join`, `bulk`, `if`, `raw`, `empty`, and the `.sql`, `.text`, `.statement` and `.values` properties give the same output as before.

New:

- `query.compile({ dialect })` gives `{ sql, values }` with the placeholders and the quotes of `databricks`, `duckdb`, `mysql`, `oracle`, `postgres`, `snowflake`, `sqlite` or `sqlserver`.
- `sql.identifier("main", "users")`: a name of 1 to 3 parts (or an array of them), quoted when the query is compiled.
- `sql.and([...])` and `sql.or([...])`: combine filters, the absent ones are skipped. `sql.where([...])` writes the WHERE clause too, or nothing without filter.
- `query.fingerprint`: identifies the queries with the same SQL and different values, computed on the first access and reused.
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

The bundle of `sql-tag` grows from about 0.9 kB to 3 kB (compressed), and the ones of the datasources that re-export `sql` by as much.

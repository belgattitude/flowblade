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

- `query.compile({ dialect })` gives `{ sql, values }` with the placeholders and the quotes of `duckdb`, `postgres` or `databricks`.
- `sql.identifier("main", "users")`: a name quoted when the query is compiled.
- `sql.and([...])` and `sql.or([...])`: combine filters, the absent ones are skipped.
- `sql.insert(rows, columns)` and `sql.set(row, columns)`: INSERT and UPDATE from objects.

The datasources, the sqlduck exports and `sql-tag-format` compile the query for their database, so these helpers work everywhere.

Fixed: `sql.bulk` inlines the fragments created by another copy of the library, they were bound as parameters.

Breaking:

- `SqlTag` isn't the `Sql` class of `sql-template-tag` any more: no `instanceof Sql`, `.strings` or `.inspect()`.
- A function or a symbol as a value, and `sql` called without a template, throw.
- Upgrade the Flowblade packages together: the fragments of an older `@flowblade/sql-tag` are not recognized.

The bundle of `sql-tag` grows from about 0.9 kB to 1.7 kB (compressed), and the ones of the datasources that re-export `sql` by as much.

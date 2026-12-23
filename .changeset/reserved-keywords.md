---
"@flowblade/sqlduck": minor
---

fix(sqlduck): the reserved keywords are refused whatever their case, and match DuckDB 2.0.1

- A `database` or a `schema` named like a reserved keyword in lower case (`order`) is refused with a clear message, in `CrossQuery` and the `source` of `QueryExporter`. It was accepted, then failed with a parser error of DuckDB.
- The source aliases of `CrossQuery` can be reserved keywords, whatever their case: `{ ORDER: ... }` was refused, while `{ order: ... }` worked. Same for the `prefix` of `createRandomTable()`.
- `duckReservedKeywords` has 24 more keywords (`SHOW`, `FULL`, `PIVOT`...), and 15 less that work without quotes (`ROW`, `CURRENT_DATE`...). The identifiers validated with `@flowblade/sqlduck/zod` and `@flowblade/sqlduck/valibot` follow it, see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/sqlduck/UPGRADE.md#unreleased).

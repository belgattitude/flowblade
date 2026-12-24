---
"@flowblade/sqlduck": patch
---

Fix the DSN of a DuckDB database whose path contains an `=`, ie: `duckdb://filesystem/db?path=/data/dt=2026-01/a.db`

The path was cut to `/data/dt`. Also, a malformed `%` in a DSN is now a validation error of `duckDsnZodSchema` and `duckDsnValibotSchema`, instead of a thrown `URIError`.

Updates `@httpx/dsn-parser` to 1.14.0, `@httpx/assert` to 0.20.0 and `@httpx/plain-object` to 2.5.0.

Sizes of this update, minified, with the dependencies except DuckDB and Kysely:

| Import | Before | After | Change |
| --- | --- | --- | --- |
| Everything of `@flowblade/sqlduck` | 144,701 B | 144,290 B | -411 B |
| Only `DuckDatabaseManager` | 128,482 B | 128,083 B | -399 B |
| Everything of `@flowblade/sqlduck/cross-query` | 249,505 B | 248,803 B | -702 B |
| Only `CrossQuery` | 247,005 B | 246,300 B | -705 B |

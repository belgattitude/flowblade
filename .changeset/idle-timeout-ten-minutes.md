---
"@flowblade/source-duckdb": minor
"@flowblade/sqlduck": minor
---

The `idleTimeoutMs` of `DuckdbDatasource` and `DuckdbConnectionManager` is now 10 minutes by default, instead of 2 hours

It never stops a running query. A load whose source sends no row for this time fails: raise `idleTimeoutMs` if your source queries are longer.

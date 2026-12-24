---
"@flowblade/sqlduck": patch
---

Update the `cross-query` skill: `DuckdbConnectionManager` is now imported from `@flowblade/source-duckdb/connection`

Upgrade `@flowblade/source-duckdb` to `0.48.0` at the same time, if you also install it: with two versions of it, the locks and the transactions of a connection aren't shared

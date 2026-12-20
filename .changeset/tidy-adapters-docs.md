---
"@flowblade/core": patch
"@flowblade/source-kysely": patch
"@flowblade/source-knex": patch
"@flowblade/source-duckdb": patch
---

JSDoc fixes (misplaced and missing docs in the adapters and `QMeta`). `source-knex` no longer copies the query bindings twice per query. `source-duckdb` resolves the connection lock state once per query instead of three times.

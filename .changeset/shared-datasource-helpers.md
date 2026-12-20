---
"@flowblade/core": minor
"@flowblade/source-kysely": patch
"@flowblade/source-knex": patch
"@flowblade/source-duckdb": patch
---

`@flowblade/core/datasource` exports helpers to implement a datasource: `getErrorMessage`, `combineSignals`, `createQueryFailure`, `createStreamError`, `createSpanLogger`, `createSavepointName` and `isDriverTransactionConflict`. The Kysely, Knex and DuckDB datasources use them instead of their own copies, no behavior change except that a thrown string is now kept as the error message by Knex and Kysely (it was "Unknown error").

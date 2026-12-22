---
"@flowblade/core": minor
"@flowblade/source-duckdb": minor
"@flowblade/source-knex": minor
"@flowblade/source-kysely": minor
---

feat: `QUERY_CONFLICT` error code (`QErrors.QueryConflict`, status 409) when a query conflicts with a concurrent write

Reported instead of `QUERY_FAILED` when a query run outside of a transaction fails because of a concurrent write: a deadlock or a serialization failure (Kysely, Knex, see `isTransactionConflict`), or two connections writing the same rows (DuckDB). It can be run again. In a transaction, the transaction still reports `TRANSACTION_CONFLICT`.

An exhaustive `switch` over `error.code` needs a case for it, and these errors are no longer an `instanceof QErrors.QueryFailed`. See the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#new-query_conflict-error-code).

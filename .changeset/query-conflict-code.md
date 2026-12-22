---
"@flowblade/core": minor
"@flowblade/source-duckdb": minor
---

feat: `QUERY_CONFLICT` error code (`QErrors.QueryConflict`, status 409) when a query conflicts with a concurrent write

Reported by `@flowblade/source-duckdb` instead of `QUERY_FAILED` when a query run outside of a transaction writes the same rows as another connection. Nothing was written: it can be run again. In a transaction, the transaction still reports `TRANSACTION_CONFLICT`.

An exhaustive `switch` over `error.code` needs a case for it.

---
"@flowblade/core": patch
---

Fix a transaction that could commit before the end of a `tx.savepoint()` that isn't awaited

- The commit kept the queries of the savepoint, even when it was undone after. The transaction now waits for its end, as it does for the queries that aren't awaited.
- On Postgres with Kysely, a savepoint undone before a nested one that it didn't await made the whole transaction fail.

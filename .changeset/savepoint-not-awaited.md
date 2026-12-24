---
"@flowblade/core": patch
"@flowblade/source-bun-sql": patch
"@flowblade/source-knex": patch
"@flowblade/source-kysely": patch
---

Fix writes that were kept or lost when a `tx.savepoint()` runs at the same time as the rest of its transaction

- The transaction waits for the end of a savepoint that isn't awaited. Its commit could keep queries that the savepoint undid after.
- With Kysely and Knex, the other queries and savepoints of the transaction now wait for the end of an open savepoint, as with Bun.sql. Undoing the savepoint also undid them, without an error.
- With Kysely and Knex, a query of `tx` in the callback of a savepoint is now refused, and the transaction fails: use the datasource given to the callback.

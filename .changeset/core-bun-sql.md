---
"@flowblade/core": minor
---

The conflicts of `Bun.sql` are recognized, and `ds.features.streaming` tells whether `stream()` is available

- `isDriverTransactionConflict()` also reads the SQLSTATE that `Bun.sql` puts in `errno`. A `KyselyDatasource` on `Bun.sql` (with `kysely-postgres-js`) then retries the serialization failures and the deadlocks, without its own `isTransactionConflict`.
- `DatasourceFeatures` has a new `streaming` field: add it to the `features` of your own datasource. With Kysely and Knex, the driver must support it too, which isn't checked.
- The column model describes a Postgres `interval` delivered as a text as a `string`.

---
"@flowblade/core": minor
"@flowblade/source-databricks-sql": minor
"@flowblade/source-duckdb": minor
"@flowblade/source-knex": minor
"@flowblade/source-kysely": minor
---

feat: `ds.features` tells what a datasource supports, according to its adapter and its database: transactions, savepoints, isolation levels, access mode, retry and cancellation of the queries, column model

`supportsTransactions(ds)`, exported by `@flowblade/core`, gives access to the transactions of a generic `DatasourceInterface`.

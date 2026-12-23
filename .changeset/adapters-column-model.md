---
"@flowblade/core": minor
"@flowblade/source-knex": minor
"@flowblade/source-kysely": minor
---

feat: the results of Kysely and Knex have a column model (`meta.columnModel`) on Postgres, MySQL, MariaDB and SQL Server: name, type, precision, how the values are delivered

- Knex: nothing to do.
- Kysely: wrap the pool given to the dialect with the new `withColumnModel()`. Already done by `createKyselyMssqlDialect()`.
- `includeColumns: false`, per query or in `defaultOptions.query`, skips it.
- The `precision` and `scale` of a `decimal` column type are now optional, see the UPGRADE.md.

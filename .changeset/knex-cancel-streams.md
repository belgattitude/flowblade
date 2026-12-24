---
"@flowblade/source-knex": minor
---

feat(source-knex): the streams that are aborted, time out or are left early are cancelled on Postgres and MySQL

- The query kept running until its end, with its connection of the pool. In a transaction, it still does.
- A stream no longer waits forever when its connection is lost (Postgres, MySQL).
- SQL Server: the rows no longer fill the memory when they are read slowly.
- With an external pool (`connectionPool` option of Knex), a query that times out no longer sends its cancellation to the default server of the driver: its connection is replaced.
- Knex 3.3 or newer is required, see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/source-knex/UPGRADE.md).

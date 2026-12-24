---
"@flowblade/source-kysely": patch
---

Fix `stream()` waiting forever when its connection is lost on Postgres and MySQL

When the pool is wrapped with `withColumnModel()`, a stream now fails with `QUERY_FAILED` when its connection is lost (ie: the database restarts). With `pg`, it also doesn't stop the process anymore, in a transaction either. Without the wrapper, nothing changes: wrap the pool, or set a `timeout`.

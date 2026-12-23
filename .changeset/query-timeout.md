---
"@flowblade/core": minor
"@flowblade/source-databricks-sql": minor
"@flowblade/source-duckdb": minor
"@flowblade/source-knex": minor
"@flowblade/source-kysely": minor
"@flowblade/sqlduck": minor
---

feat: `timeout` option (milliseconds) for the queries and streams, with a default per datasource

```typescript
const ds = new KyselyDatasource({
  connection: db,
  defaultOptions: {
    query: { timeout: 30_000 }, // 30 seconds, also used by queryOrThrow(), queryOne()...
    stream: { timeout: 300_000 }, // 5 minutes
  },
});

// The first of the two to abort wins
await ds.query(query, { timeout: 5_000, signal: request.signal }); // 5 seconds
```

The error is the one of `AbortSignal.timeout()`: `ABORTED` with a `TimeoutError` as `cause`. `Infinity` disables the default. In `CrossQuery`, the timeout covers the sources and the DuckDB query. It replaces the default timeouts of the datasources used in it.

- The timeout includes the wait for a connection. `@flowblade/source-knex` doesn't run a query aborted meanwhile: it was run later, once the pool had a connection.
- `@flowblade/source-knex`: a query still running after its `timeout` is cancelled (Postgres, MySQL), or its connection is replaced (SQL Server, outside of a transaction), to give the connection back.
- `@flowblade/source-knex`: on SQL Server, a stream aborted or left early cancels its request before it gives the connection back. The next query of the connection could wait forever, and the transaction couldn't be committed.
- `@flowblade/source-duckdb`: an abort or a timeout only interrupts its own query, no longer the other ones sent on the same connection. `getColumnModel()` is interrupted too. New `runOnConnection()` to do the same with the queries sent directly on the connection.
- `@flowblade/source-kysely`: when the dialect doesn't support the `inflightQueryAbortStrategy` (ie: SQLite), the query runs with `"ignore query"` and a warning (once) instead of failing.
- `@flowblade/source-kysely`: a transaction waits for its aborted queries to end on the database before the commit or the rollback.
- `@flowblade/sqlduck`: `QueryExporter` doesn't use the default `timeout` of its datasource, an export can take much longer than a query.
- `@flowblade/sqlduck`: `CrossQuery` returns `ABORTED` when a source is aborted by the default timeout of its datasource. With `dedupeConcurrentLoads` or a `cache`, the calls with and without a timeout don't share their loads in progress.
- `@flowblade/sqlduck`: `DuckTableLoader` rejects with the abort reason when a statement is interrupted, and `withMaterializedKyselyQuery()` returns the failures of the row count instead of throwing them. New optional `signal` in the context of the load strategies and in `DuckDatabaseManager.checkpoint()`.
- `@flowblade/sqlduck`: an aborted load no longer waits for the other queries of the connection to close its appender or to checkpoint. `CrossQuery.close()` waits up to 1 second for the tables that an aborted call didn't have the time to drop, then logs a warning.

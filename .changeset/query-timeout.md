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

- The timeout includes the wait for a connection. `@flowblade/source-knex` and `@flowblade/source-kysely` (Kysely 0.28) don't run a query aborted meanwhile: it was run later, once the pool had a connection.
- `@flowblade/source-knex`: a query still running after its `timeout` is cancelled (Postgres, MySQL), or its connection is replaced (SQL Server, outside of a transaction), to give the connection back.
- `@flowblade/source-duckdb`: an abort or a timeout only interrupts its own query, no longer the other ones sent on the same connection. `getColumnModel()` is interrupted too. New `runOnConnection()` to do the same with the queries sent directly on the connection.
- `@flowblade/source-kysely`: when the dialect doesn't support the `inflightQueryAbortStrategy` (ie: SQLite), the query runs with `"ignore query"` and a warning (once) instead of failing.
- `@flowblade/source-kysely`: a transaction waits for its aborted queries to end on the database before the commit or the rollback. With Kysely 0.28, a query with an already aborted signal isn't run.
- `@flowblade/sqlduck`: `QueryExporter` doesn't use the default `timeout` of its datasource, an export can take much longer than a query.
- `@flowblade/sqlduck`: `CrossQuery` returns `ABORTED` when a source is aborted by the default timeout of its datasource. With `dedupeConcurrentLoads` or a `cache`, the calls with and without a timeout don't share their loads in progress.
- `@flowblade/sqlduck`: `DuckTableLoader` rejects with the abort reason when a statement is interrupted, and `withMaterializedKyselyQuery()` returns the failures of the row count instead of throwing them. New optional `signal` in the context of the load strategies.

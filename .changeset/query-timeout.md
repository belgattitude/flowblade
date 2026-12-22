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
    query: { timeout: 30_000 }, // also used by queryOrThrow(), queryOne()...
    stream: { timeout: 300_000 },
  },
});

// The first of the two to abort wins
await ds.query(query, { timeout: 5_000, signal: request.signal });
```

The error is the one of `AbortSignal.timeout()`: `ABORTED` with a `TimeoutError` as `cause`. `Infinity` disables the default. In `CrossQuery`, the timeout covers the sources and the DuckDB query. It replaces the default timeouts of the datasources used in it.

- `@flowblade/source-duckdb`: an abort or a timeout only interrupts its own query, no longer the other ones sent on the same connection.
- `@flowblade/source-kysely`: when the dialect doesn't support the `inflightQueryAbortStrategy` (ie: SQLite), the query runs with `"ignore query"` and a warning instead of failing.
- `@flowblade/sqlduck`: `QueryExporter` doesn't use the default `timeout` of its datasource, an export can take much longer than a query.

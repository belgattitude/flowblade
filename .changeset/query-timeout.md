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

The error is the one of `AbortSignal.timeout()`: `ABORTED` with a `TimeoutError` as `cause`. `Infinity` disables the default. In `CrossQuery`, the timeout covers the sources and the DuckDB query.

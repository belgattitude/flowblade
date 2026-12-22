---
"@flowblade/core": minor
"@flowblade/source-duckdb": minor
---

feat(source-duckdb): `retry` option of `query()`, to run it again on a `QUERY_CONFLICT`

```typescript
const ds = new DuckdbDatasource({
  connection: manager,
  defaultOptions: { query: { retry: { maxRetries: 3 } } }, // off by default
});
```

Same options and exponential backoff as the transactions. The connection is released during the wait (kept in a `withConnection()` callback), `signal` and `timeout` cover all the attempts. `@flowblade/core/datasource` exports the `runQueryWithRetry()` helper.

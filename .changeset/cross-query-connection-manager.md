---
"@flowblade/source-duckdb": minor
"@flowblade/sqlduck": minor
---

`CrossQuery` runs several calls at the same time with a `DuckdbConnectionManager` (#1628):

```typescript
const manager = new DuckdbConnectionManager({ instance, maxConnections: 8 });
const cross = new CrossQuery({
  duckdb: new DuckdbDatasource({ connection: manager }),
});

await cross.query(statement, { priority: "high" });
```

- Each call holds one connection from its first load to the drop of its tables: `query()`, `stream()`, `withTables()` and the exports of the `QueryExporter`. `ds.withConnection()` isn't needed anymore.
- A call keeps its connection while its sources load: set `maxConnections` to the number of calls to run at the same time. With slow sources, 2 connections can be slower than a single one.
- New `priority` option (`"low"`, `"normal"` or `"high"`) for these calls, and for the exports of a `sql` query.
- The `signal`, the `timeout` and `cross.close()` also stop the wait for a connection. The wait is in the meta, as a `cross-query:acquire` span.
- The connections share the cached tables, the loads in progress and the `storage: { file }`.
- A callback that goes on after `cross.close()` has its queries refused, they don't run on another connection. `getConnectionLifecycle()` of `@flowblade/source-duckdb` has a `refuseLateQueries()` for it.
- `QueryExporter` exports a Kysely `source` with a `DuckdbConnectionManager`, it failed before.

Nothing changes with a single connection.

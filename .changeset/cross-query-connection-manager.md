---
"@flowblade/sqlduck": minor
---

`CrossQuery` runs several calls at the same time with a `DuckdbConnectionManager` (#1628):

```typescript
const manager = new DuckdbConnectionManager({ instance, maxConnections: 2 });
const cross = new CrossQuery({
  duckdb: new DuckdbDatasource({ connection: manager }),
});

await cross.query(statement, { priority: "high" });
```

- Each call holds one connection from its first load to the drop of its tables: `query()`, `stream()`, `withTables()` and the exports of the `QueryExporter`. `ds.withConnection()` isn't needed anymore.
- New `priority` option (`"low"`, `"normal"` or `"high"`) for these calls, and for the exports of a `sql` query.
- The `signal`, the `timeout` and `cross.close()` also stop the wait for a connection. The wait is in the meta, as a `cross-query:acquire` span.
- The connections share the cached tables, the loads in progress and the `storage: { file }`.
- `QueryExporter` exports a Kysely `source` with a `DuckdbConnectionManager`, it failed before.

Nothing changes with a single connection.

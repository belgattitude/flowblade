---
"@flowblade/sqlduck": minor
---

`DuckSettingsManager` accepts a `DuckdbDatasource`, to use `withSessionSettings()` with a `DuckdbConnectionManager`

```typescript
const settings = new DuckSettingsManager(ds);

await settings.withSessionSettings(
  { preserve_insertion_order: false },
  async (pinned) => await pinned.queryOrThrow(statement)
);
```

- The callback receives a datasource that stays on the connection with the settings. In the callback, `ds`, and a `CrossQuery` or a `QueryExporter` using it, run on this connection too. Before, with a manager, their queries ran on another connection without the settings, and without any error.
- With a manager, several calls can run at the same time, each one on its own connection.
- `new DuckSettingsManager(conn)` still works.

Also fix two cases where the settings were never restored on a connection: when a query failed in a transaction around the call, and when the callback left a stream half read. They are now restored when the transaction or the stream ends.

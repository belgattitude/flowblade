---
"@flowblade/source-duckdb": minor
---

feat(source-duckdb): `DuckdbConnectionManager`, run the queries on several connections with a priority queue

```typescript
const instance = await DuckDBInstance.create("/data/app.duckdb");
const manager = new DuckdbConnectionManager({ instance, maxConnections: 2 });

const ds = new DuckdbDatasource({ connection: manager, priority: "low" });
await ds.query(query, { priority: "high" }); // the query wins
```

- Each query, stream and transaction has its own connection: transactions no longer block the other queries, and an abort only interrupts its own query.
- `priority`: `"low"`, `"normal"` (default) or `"high"`, per datasource and per call.
- `scheduling`: `"priority"` (default) or `"fifo"`; `acquireTimeoutMs`: maximum wait for a connection.
- `manager.close()` gives the running queries a grace period (`closeGracePeriodMs`, 5 seconds by default), then aborts them: `ABORTED` with a `DuckdbManagerClosedError` as `cause`.
- `ds.withConnection()` runs several queries on the same connection, ie: for `TEMP` tables or sqlduck.

A datasource on a single `DuckDBConnection` works as before. Adds the `p-queue` dependency.

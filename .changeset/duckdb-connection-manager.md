---
"@flowblade/core": minor
"@flowblade/source-duckdb": minor
"@flowblade/source-knex": minor
"@flowblade/source-kysely": minor
"@flowblade/sqlduck": minor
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
- `maxConnections` is 2 by default: a running query keeps a thread of the Node.js pool busy, set `UV_THREADPOOL_SIZE` to use more.
- A `CrossQuery` built on the connection of a `withConnection()` or `transaction()` callback drops its tables, cached ones included, and detaches its file before the connection is closed, at the end of the callback or by `manager.close()`. `DuckTableLoader` stops as well when the manager closes.
- The cleanup of `CrossQuery` never waits for the manager: the tables are dropped and the file detached also when all its connections are in use, or when it's closed. A table that can't be dropped is now logged as a warning.
- The `CrossQuery` instances using the same `storage: { file }` share it: it's detached with the last one.
- For your own code, see `getConnectionLifecycle()`.

Nothing can hold a connection forever anymore, with a manager or a single `DuckDBConnection`:

- `acquireTimeoutMs` (30 seconds by default) also applies to a single connection: a call waiting for a transaction, a stream or `withConnectionLock()` fails with a `DuckdbAcquireTimeoutError` as `cause`, unless a query is still running. It ends the calls waiting for each other.
- `idleTimeoutMs` (2 hours by default): a stream, transaction, `withConnection()` or `withConnectionLock()` keeping a connection without using it is aborted, with a `DuckdbIdleTimeoutError` as `cause`. It never stops a running query, and a free connection stays available. The callback of `withConnectionLock()` receives a `signal`.
- The callback of an aborted transaction has 1 second to end, the transaction is then rolled back even if it goes on. Same for Kysely and Knex. With DuckDB, the late queries of this callback are refused, also the ones of the datasource it was called on. Same for the callback of an aborted `withConnection()`.
- An aborted `DuckTableLoader` no longer waits for a source that never ends. Its last `onProgress` call runs once the connection is released, it can't fail the load.
- `runOnConnection()` throws when called in the callback of another one on the same connection.

The time waiting for a connection is in the meta: `acquireTimeMs` in the `sql` spans of DuckDB, Kysely and Knex, and in the `transaction` spans of DuckDB. It's no longer part of their `timeMs`, nor of `meta.getTotalTimeMs()`. A query that fails to get a connection returns its error, with the time it waited.

Adds the `p-queue` dependency.

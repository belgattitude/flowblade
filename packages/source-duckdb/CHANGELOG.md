# @flowblade/source-duckdb

## 0.49.0

### Minor Changes

- [#1721](https://github.com/belgattitude/flowblade/pull/1721) [`91981f0`](https://github.com/belgattitude/flowblade/commit/91981f0e3796464ca3103eecb8a7c30123d670ee) Thanks [@belgattitude](https://github.com/belgattitude)! - Breaking: the deprecated APIs of `@flowblade/core` are removed
  
  | Removed | Use instead |
  | --- | --- |
  | `retry: { maxRetries: 3 }` | `retry: { maxAttempts: 4 }`, the first attempt is counted |
  | `retry: { delayMs }` | `baseDelayMs` and `maxDelayMs`. Alone, `delayMs` didn't enable the retries, `baseDelayMs` does: add `maxAttempts: 1` where nothing else enabled them (no `retry: true` on the call, no `maxRetries` in `defaultOptions`) |
  | `createExponentialBackoff()`, `ExponentialBackoffOptions`, `BackoffJitter` | `baseDelayMs` and `maxDelayMs` |
  | `TransactionRetryOptions` | `DatasourceRetryOptions` |
  | `result.getOrThrow()` | `ds.queryOrThrow()` or `ds.queryOneOrThrow()` |
  | `columns` of a SQL span and of `createSqlSpan()`, `QMetaSqlColumn` | `meta.columnModel` |
  | `new QMeta({ cm })` | `new QMeta({ columnModel })` |
  
  In JavaScript, `maxRetries` and `delayMs` are now ignored without an error, and a `retry` object with only them enables up to 4 attempts: replace `retry: { maxRetries: 0 }` with `retry: { maxAttempts: 1 }`. See the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md).

### Patch Changes

- Updated dependencies [[`91981f0`](https://github.com/belgattitude/flowblade/commit/91981f0e3796464ca3103eecb8a7c30123d670ee), [`7f60ffd`](https://github.com/belgattitude/flowblade/commit/7f60ffd2dc44b97116b5f9603a8eb23e2ee59225)]:
  - @flowblade/core@0.23.0

## 0.48.0

### Minor Changes

- [#1712](https://github.com/belgattitude/flowblade/pull/1712) [`cfb68dd`](https://github.com/belgattitude/flowblade/commit/cfb68ddfceb966c98f2ba6314d58bbf56f07000c) Thanks [@belgattitude](https://github.com/belgattitude)! - Breaking: `DuckdbConnectionManager`, and the functions working on a DuckDB connection, have their own import path, `@flowblade/source-duckdb/connection`
  
  ```diff
  - import { DuckdbConnectionManager, DuckdbDatasource } from "@flowblade/source-duckdb";
  + import { DuckdbDatasource } from "@flowblade/source-duckdb";
  + import { DuckdbConnectionManager } from "@flowblade/source-duckdb/connection";
  ```
  
  These exports move:
  
  - `DuckdbConnectionManager`, `DuckdbConnectionManagerParams`, `DuckdbManagerClosedError` and `DuckdbQueueFullError`
  - `withConnectionLock`, `runOnConnection`, `isInConnectionTransaction`, `getConnectionLifecycle` and `DuckdbConnectionLifecycle`
  
  Without the manager, `@flowblade/source-duckdb` is 16 kB smaller: 85 kB instead of 101 kB (uncompressed).

- [#1710](https://github.com/belgattitude/flowblade/pull/1710) [`259f990`](https://github.com/belgattitude/flowblade/commit/259f9905db3621c3691e61003dedf02d58d6f017) Thanks [@belgattitude](https://github.com/belgattitude)! - New `exclusive` option of `withConnectionLock()`, for a cleanup that DuckDB refuses while a stream is being read, or in a transaction in which a query has failed
  
  It waits for the end of the streams, and of the transaction it's called in, then runs before the next queries on the connection:
  
  ```typescript
  import { withConnectionLock } from "@flowblade/source-duckdb/connection";
  
  void withConnectionLock(
    conn,
    async () => {
      await conn.run("RESET SESSION default_order");
    },
    { exclusive: true }
  );
  ```

## 0.47.0

### Minor Changes

- [#1702](https://github.com/belgattitude/flowblade/pull/1702) [`aa5f653`](https://github.com/belgattitude/flowblade/commit/aa5f653e0059bae257e5bec96ff8f6bcc431c53a) Thanks [@belgattitude](https://github.com/belgattitude)! - Ship skills for coding agents (Claude Code, Cursor, Codex...) in the package. They explain how to set it up, how to use it, and the mistakes to avoid.
  
  With pnpm 12.11 or newer, run `pnpm approve` to link them. With another package manager, run `npx @tanstack/intent@latest install`. See [Use with coding agents](https://flowblade.pages.dev/docs/coding-agents).

### Patch Changes

- [#1708](https://github.com/belgattitude/flowblade/pull/1708) [`ccf19b0`](https://github.com/belgattitude/flowblade/commit/ccf19b08e2c1d67023f84ad29eaaf1b4466711aa) Thanks [@belgattitude](https://github.com/belgattitude)! - Smaller packages: the JSDoc is removed from the JavaScript files
  
  It stays in the types (`.d.ts`), so your editor still shows it. The size of your bundles doesn't change.
  
  | Package | JavaScript files | Download |
  | --- | --- | --- |
  | `core` | 115.6 kB → 66.8 kB (-42%) | 95.3 kB → 82.1 kB (-14%) |
  | `source-bun-sql` | 30.7 kB → 19.8 kB (-36%) | 16.3 kB → 14.5 kB (-11%) |
  | `source-databricks-sql` | 16.5 kB → 8.5 kB (-48%) | 14.8 kB → 13.9 kB (-6%) |
  | `source-duckdb` | 99.2 kB → 58.0 kB (-42%) | 78.3 kB → 66.2 kB (-15%) |
  | `source-knex` | 38.0 kB → 24.4 kB (-36%) | 26.9 kB → 22.4 kB (-17%) |
  | `source-kysely` | 60.0 kB → 34.1 kB (-43%) | 61.0 kB → 53.7 kB (-12%) |
  | `sql-tag-format` | 3.2 kB → 1.1 kB (-64%) | 10.5 kB → 9.9 kB (-6%) |
  | `sql-tag` | 23.4 kB → 10.8 kB (-54%) | 28.1 kB → 25.0 kB (-11%) |
  | `sqlduck` | 297.3 kB → 212.5 kB (-29%) | 182.4 kB → 155.2 kB (-15%) |
- Updated dependencies [[`94c147f`](https://github.com/belgattitude/flowblade/commit/94c147f57c6258f9832d06820255f91203630559), [`ccf19b0`](https://github.com/belgattitude/flowblade/commit/ccf19b08e2c1d67023f84ad29eaaf1b4466711aa), [`aa5f653`](https://github.com/belgattitude/flowblade/commit/aa5f653e0059bae257e5bec96ff8f6bcc431c53a), [`ccf19b0`](https://github.com/belgattitude/flowblade/commit/ccf19b08e2c1d67023f84ad29eaaf1b4466711aa), [`06e273a`](https://github.com/belgattitude/flowblade/commit/06e273ac0579dd0a5b5f8ca8c4ca4ba71481e67e)]:
  - @flowblade/core@0.22.0
  - @flowblade/sql-tag@0.9.0

## 0.46.1

### Patch Changes

- [#1693](https://github.com/belgattitude/flowblade/pull/1693) [`a0e5bac`](https://github.com/belgattitude/flowblade/commit/a0e5bac5964d83f5612d0a59fd6aedb789f6f80b) Thanks [@belgattitude](https://github.com/belgattitude)! - `ds.features.streaming` is `true`: the adapter has `stream()`
- Updated dependencies [[`a0e5bac`](https://github.com/belgattitude/flowblade/commit/a0e5bac5964d83f5612d0a59fd6aedb789f6f80b)]:
  - @flowblade/core@0.21.0

## 0.46.0

### Minor Changes

- [#1690](https://github.com/belgattitude/flowblade/pull/1690) [`68a6c1c`](https://github.com/belgattitude/flowblade/commit/68a6c1cb7634c5e82b717c5f44b2a26332a8c214) Thanks [@belgattitude](https://github.com/belgattitude)! - feat: `ds.features.streamCancellation` tells if the query of an aborted `stream()` can be stopped on the database
  
  Your own datasources must set it when they declare their `features`, see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md).

### Patch Changes

- Updated dependencies [[`68a6c1c`](https://github.com/belgattitude/flowblade/commit/68a6c1cb7634c5e82b717c5f44b2a26332a8c214)]:
  - @flowblade/core@0.20.0

## 0.45.0

### Minor Changes

- [#1680](https://github.com/belgattitude/flowblade/pull/1680) [`568cd27`](https://github.com/belgattitude/flowblade/commit/568cd273891443efa1631267a3751d00ac5fa87c) Thanks [@belgattitude](https://github.com/belgattitude)! - `await using manager = new DuckdbConnectionManager({ instance })` closes the manager at the end of the block
  
  The queries of the manager still running have its `closeGracePeriodMs` to end, like with `close()`, then they are aborted. With `using instance = await DuckDBInstance.create()`, and `await using cross = new CrossQuery(...)`, everything is closed in the right order, also when something throws. `cross` is closed first, and aborts its running calls right away: await them before the end of the block. Node.js 22 needs a compilation for this syntax: `close()` in a `finally` does the same.

## 0.44.0

### Minor Changes

- [#1662](https://github.com/belgattitude/flowblade/pull/1662) [`62f8846`](https://github.com/belgattitude/flowblade/commit/62f88464b364ac39d0dc09a3fdaf337a0325a2c5) Thanks [@belgattitude](https://github.com/belgattitude)! - Timeouts that contradict each other throw a `RangeError`, instead of being silently ignored
  
  - `retry`: a `baseDelayMs` longer than the `maxDelayMs` set with it, or than its default
  - `cross.stream()`: an `idleTimeoutMs` longer than the one of the DuckDB connection, which would close the stream first
  - `toResponse()`: an `idleTimeoutMs` longer than the `maxStreamTimeMs` set with it
  
  New `getIdleTimeoutMs()` method of `DuckdbDatasource`, and `idleTimeoutMs` property of `DuckdbConnectionManager`.

- [#1662](https://github.com/belgattitude/flowblade/pull/1662) [`62f8846`](https://github.com/belgattitude/flowblade/commit/62f88464b364ac39d0dc09a3fdaf337a0325a2c5) Thanks [@belgattitude](https://github.com/belgattitude)! - `CrossQuery` calls don't wait for each other's sources any more ([#1658](https://github.com/belgattitude/flowblade/issues/1658))
  
  With a `DuckdbConnectionManager`, a call now takes one of the `maxConnections` once its sources are loaded, for its DuckDB query. 16 calls with 200 ms sources and `maxConnections: 2` take 226 ms instead of 1,658 ms.
  
  - New `maxLoadingConnections` option of the manager, `16` by default or `maxConnections` when it's higher: the number of calls loading their sources at the same time. It limits the queries sent to the other databases, and the memory of the loaded tables.
  - `manager.getStats()` also returns `loading` and `maxLoadingConnections`.
  - The meta has two `cross-query:acquire` spans: before the loads, then before the DuckDB query.

- [#1662](https://github.com/belgattitude/flowblade/pull/1662) [`62f8846`](https://github.com/belgattitude/flowblade/commit/62f88464b364ac39d0dc09a3fdaf337a0325a2c5) Thanks [@belgattitude](https://github.com/belgattitude)! - The `idleTimeoutMs` of `DuckdbDatasource` and `DuckdbConnectionManager` is now 10 minutes by default, instead of 2 hours
  
  It never stops a running query. A load whose source sends no row for this time fails: raise `idleTimeoutMs` if your source queries are longer.

### Patch Changes

- [#1661](https://github.com/belgattitude/flowblade/pull/1661) [`7cbf8d6`](https://github.com/belgattitude/flowblade/commit/7cbf8d6adfb98aea0d15fbfcd6b985101398ef93) Thanks [@belgattitude](https://github.com/belgattitude)! - fix(source-duckdb): aborting a query doesn't stop a stream open on the same connection any more ([#1659](https://github.com/belgattitude/flowblade/issues/1659))
  
  DuckDB refuses a query while a stream is open on its connection (`Resource In Use Error`). When this query was aborted at the same time, the stream failed with `INTERRUPT Error: Interrupted!` at its next read.
- Updated dependencies [[`62f8846`](https://github.com/belgattitude/flowblade/commit/62f88464b364ac39d0dc09a3fdaf337a0325a2c5)]:
  - @flowblade/core@0.19.0

## 0.43.0

### Minor Changes

- [#1655](https://github.com/belgattitude/flowblade/pull/1655) [`31272b9`](https://github.com/belgattitude/flowblade/commit/31272b9f9b45cc9b0fafa3315eb155072aa99c21) Thanks [@belgattitude](https://github.com/belgattitude)! - `CrossQuery` runs several calls at the same time with a `DuckdbConnectionManager` ([#1628](https://github.com/belgattitude/flowblade/issues/1628)):
  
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
  - A callback that goes on after `cross.close()` has its queries refused, they don't run on another connection. `getConnectionLifecycle()` of `@flowblade/source-duckdb` has a `refuseLateQueries()` for it.
  - `QueryExporter` exports a Kysely `source` with a `DuckdbConnectionManager`, it failed before.
  
  Nothing changes with a single connection.

### Patch Changes

- [#1652](https://github.com/belgattitude/flowblade/pull/1652) [`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8) Thanks [@belgattitude](https://github.com/belgattitude)! - docs: the package homepage and the README links open the documentation website, `https://flowblade.pages.dev`
- Updated dependencies [[`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8), [`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8)]:
  - @flowblade/core@0.18.0
  - @flowblade/sql-tag@0.8.1

## 0.42.0

### Minor Changes

- [#1646](https://github.com/belgattitude/flowblade/pull/1646) [`d1162c9`](https://github.com/belgattitude/flowblade/commit/d1162c9e3c30405a6aa843d53c8a4c8747a69982) Thanks [@belgattitude](https://github.com/belgattitude)! - feat: `ds.features` tells what a datasource supports, according to its adapter and its database: transactions, savepoints, isolation levels, access mode, retry and cancellation of the queries, column model
  
  `supportsTransactions(ds)`, exported by `@flowblade/core`, gives access to the transactions of a generic `DatasourceInterface`.

- [#1646](https://github.com/belgattitude/flowblade/pull/1646) [`d1162c9`](https://github.com/belgattitude/flowblade/commit/d1162c9e3c30405a6aa843d53c8a4c8747a69982) Thanks [@belgattitude](https://github.com/belgattitude)! - feat: common `retry` option for the queries and the transactions, with an exponential backoff and jitter
  
  - `query()`, `queryOrThrow()`, `queryOne()` and `queryOneOrThrow()` of `KyselyDatasource` and `KnexDatasource` have a `retry` option, like `DuckdbDatasource`. Set it per query, or for all of them with `defaultOptions.query.retry`.
  - `retry: true` enables the retries with the default options, `retry: false` disables them for a call. The constructors throw a `RangeError` when a default `retry` option is invalid.
  - `retry` has new fields for the queries and the transactions: `maxAttempts` (4 by default), `baseDelayMs` (250ms), `maxDelayMs` (5 seconds) and `shouldRetry` (the conflicts by default). `maxRetries`, `delayMs` and `createExponentialBackoff()` still work, but are deprecated.
  - The default delay is now 0-250ms, 0-500ms then 0-1s (full jitter), see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#new-retry-options).
  - `withDbRetry()`, exported by `@flowblade/core`, retries any function that throws or returns a `QResult`, and gives it the `signal`. `isTransientDbError()` tells whether an error is a conflict that can be retried.
  - The metadata of a query has the number of `retries`.
  - `assertNumericDelay()`, exported by `@flowblade/core/datasource`, checks an option holding a number of milliseconds. `DuckdbConnectionManager` and `DuckdbDatasource` now refuse a delay given as a string.

### Patch Changes

- Updated dependencies [[`d1162c9`](https://github.com/belgattitude/flowblade/commit/d1162c9e3c30405a6aa843d53c8a4c8747a69982), [`d1162c9`](https://github.com/belgattitude/flowblade/commit/d1162c9e3c30405a6aa843d53c8a4c8747a69982)]:
  - @flowblade/core@0.17.0

## 0.41.0

### Minor Changes

- [#1641](https://github.com/belgattitude/flowblade/pull/1641) [`c14adc2`](https://github.com/belgattitude/flowblade/commit/c14adc2fc07249e3e8f68939c34358c4f6ad753f) Thanks [@belgattitude](https://github.com/belgattitude)! - feat: `maxQueueSize` option of `DuckdbConnectionManager`, the maximum number of calls waiting for a connection
  
  ```typescript
  const manager = new DuckdbConnectionManager({
    instance,
    maxConnections: 2,
    maxQueueSize: 100, // 2 running, 100 waiting, the next one is refused
  });
  
  const { data, error } = await ds.query(query);
  if (error?.cause instanceof DuckdbQueueFullError) {
    return new Response("Too busy", { status: 503 });
  }
  ```
  
  Without it, nothing changes: the queue has no limit (`Infinity`). A refused call fails right away with a `DuckdbQueueFullError` as `cause`, rather than after `acquireTimeoutMs`, and never runs later.

## 0.40.0

### Minor Changes

- [#1632](https://github.com/belgattitude/flowblade/pull/1632) [`c441869`](https://github.com/belgattitude/flowblade/commit/c44186991ef16d10478218a2543f880bdeebc17a) Thanks [@belgattitude](https://github.com/belgattitude)! - feat(source-duckdb): `DuckdbConnectionManager`, run the queries on several connections with a priority queue
  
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

- [#1632](https://github.com/belgattitude/flowblade/pull/1632) [`c441869`](https://github.com/belgattitude/flowblade/commit/c44186991ef16d10478218a2543f880bdeebc17a) Thanks [@belgattitude](https://github.com/belgattitude)! - feat(source-duckdb): `retry` option of `query()`, to run it again on a `QUERY_CONFLICT`
  
  ```typescript
  const ds = new DuckdbDatasource({
    connection: manager,
    defaultOptions: { query: { retry: { maxRetries: 3 } } }, // off by default
  });
  ```
  
  Same options and exponential backoff as the transactions. The connection is released during the wait (kept in a `withConnection()` callback), `signal` and `timeout` cover all the attempts. `@flowblade/core/datasource` exports the `runQueryWithRetry()` helper.

- [#1632](https://github.com/belgattitude/flowblade/pull/1632) [`c441869`](https://github.com/belgattitude/flowblade/commit/c44186991ef16d10478218a2543f880bdeebc17a) Thanks [@belgattitude](https://github.com/belgattitude)! - feat: `QUERY_CONFLICT` error code (`QErrors.QueryConflict`, status 409) when a query conflicts with a concurrent write
  
  Reported instead of `QUERY_FAILED` when a query run outside of a transaction fails because of a concurrent write: a deadlock or a serialization failure (Kysely, Knex, see `isTransactionConflict`), or two connections writing the same rows (DuckDB). It can be run again. In a transaction, the transaction still reports `TRANSACTION_CONFLICT`.
  
  An exhaustive `switch` over `error.code` needs a case for it, and these errors are no longer an `instanceof QErrors.QueryFailed`. See the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#new-query_conflict-error-code).

- [#1629](https://github.com/belgattitude/flowblade/pull/1629) [`7ec166b`](https://github.com/belgattitude/flowblade/commit/7ec166b4ca91d9ebbebb0b930d3493781fcdb39b) Thanks [@belgattitude](https://github.com/belgattitude)! - feat: `timeout` option (milliseconds) for the queries and streams, with a default per datasource
  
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

### Patch Changes

- Updated dependencies [[`c441869`](https://github.com/belgattitude/flowblade/commit/c44186991ef16d10478218a2543f880bdeebc17a), [`c441869`](https://github.com/belgattitude/flowblade/commit/c44186991ef16d10478218a2543f880bdeebc17a), [`c441869`](https://github.com/belgattitude/flowblade/commit/c44186991ef16d10478218a2543f880bdeebc17a), [`7ec166b`](https://github.com/belgattitude/flowblade/commit/7ec166b4ca91d9ebbebb0b930d3493781fcdb39b)]:
  - @flowblade/core@0.16.0

## 0.39.2

### Patch Changes

- Updated dependencies [[`8170e97`](https://github.com/belgattitude/flowblade/commit/8170e9763ca01c937e5990091b902fda6a02a9ad)]:
  - @flowblade/sql-tag@0.8.0

## 0.39.1

### Patch Changes

- Updated dependencies [[`412bec1`](https://github.com/belgattitude/flowblade/commit/412bec158dac972fc2100756b85fc4ebf4b41624)]:
  - @flowblade/core@0.15.0

## 0.39.0

### Minor Changes

- [#1613](https://github.com/belgattitude/flowblade/pull/1613) [`b6ac557`](https://github.com/belgattitude/flowblade/commit/b6ac5573843ca05f688d723130d87e55af0b6380) Thanks [@belgattitude](https://github.com/belgattitude)! - feat(sql-tag): own fragment builder without `sql-template-tag`, `compile()` and new helpers
  
  `@flowblade/sql-tag` has no dependency any more. `sql`, `join`, `bulk`, `if`, `raw`, `empty`, and the `.sql`, `.text`, `.statement` and `.values` properties give the same output as before.
  
  New:
  
  - `query.compile({ dialect })` gives `{ sql, values }` with the placeholders and the quotes of `databricks`, `duckdb`, `mysql`, `oracle`, `postgres`, `snowflake`, `sqlite` or `sqlserver`.
  - `sql.identifier("main", "users")`: a name of 1 to 3 parts (or an array of them), quoted when the query is compiled.
  - `sql.and([...])` and `sql.or([...])`: combine filters, the absent ones are skipped. `sql.where([...])` writes the WHERE clause too, or nothing without filter.
  - `sql.number(10)`: write a number where the database refuses a parameter, safer than `sql.raw`.
  - `sql.groupBy([...])` and `sql.orderBy([...])`: nothing is written without item. `sql.orderBy(items, allowed)` sorts by the columns chosen by a user, among the allowed ones.
  - `sql.in(column, values)` and `sql.notIn(column, values)`: an empty list matches no row, or every row.
  - `sql.like({ contains })`, `startsWith` or `endsWith`, with `ignoreCase`: search a text literally, its wildcards are escaped.
  - `sql.insert(rows, columns)` and `sql.set(row, columns)`: INSERT and UPDATE from objects.
  
  The datasources, the sqlduck exports and `sql-tag-format` compile the query for their database, so these helpers work everywhere.
  
  Fixed: `sql.bulk` inlines the fragments created by another copy of the library, they were bound as parameters.
  
  Breaking, see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/sql-tag/UPGRADE.md#unreleased):
  
  - Upgrade the Flowblade packages together: the fragments of an older `@flowblade/sql-tag` are bound as parameters.
  - Fragments created with `sql-template-tag` are bound as parameters too, use the helpers of `sql`.
  - `SqlTag` isn't the `Sql` class of `sql-template-tag` any more: no `instanceof Sql`, `.strings` or `.inspect()`. `{ ...query }` has no `sql`, `values` or `compile()`, and `JSON.stringify(query)` is `{}`: use the result of `compile()`.
  - `query.values` is a new array on each access, changing it doesn't change the query.
  - A function, a symbol or an array of fragments (use `sql.join`) as a value, and `sql` called as a function with a string or a plain array, throw.
  - `QueryExporter` (sqlduck) only accepts a query of the `sql` tag, not an object with `text` and `values`.
  
  The bundle of `sql-tag` grows from about 0.9 kB to 2.3 kB (compressed), and the ones of the datasources that re-export `sql` by as much.

### Patch Changes

- Updated dependencies [[`b6ac557`](https://github.com/belgattitude/flowblade/commit/b6ac5573843ca05f688d723130d87e55af0b6380)]:
  - @flowblade/sql-tag@0.7.0

## 0.38.0

### Minor Changes

- [#1602](https://github.com/belgattitude/flowblade/pull/1602) [`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869) Thanks [@belgattitude](https://github.com/belgattitude)! - Raise the minimum supported Node.js version to 22.23 (`engines.node` is now `>=22.23.0`, it was `>=22.18.0`). Node 24 and 26 are unaffected. No API change.

- [#1604](https://github.com/belgattitude/flowblade/pull/1604) [`d99769e`](https://github.com/belgattitude/flowblade/commit/d99769e1919bb7aa93b503f0650ff88dea54157b) Thanks [@belgattitude](https://github.com/belgattitude)! - Update `@duckdb/node-api` to `2.0.1-r.2` (the peer range is now `^2.0.1-r.2`).
  
  `@flowblade/sqlduck` can now load VARIANT columns, with every load strategy: use `zodCodecs.variant` (or `.meta({ duckdbType: "VARIANT" })`) in the Zod schema. Values can be a boolean, finite number, bigint or string (the type is inferred: integral numbers outside the int64 range are stored as `DOUBLE`, bigints outside the HUGEINT range as `BIGNUM`), or a `DuckDBVariantValue` built with `variantValue(value, type)`. A bare `Date`, array or object is rejected as its DuckDB type is ambiguous, and so is `variantValue(null)` (use `null`). The row type of a `zodCodecs.variant` field is `VariantInput`. `DuckValueConverter.toVariant` is added.

### Patch Changes

- Updated dependencies [[`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869)]:
  - @flowblade/core@0.14.0
  - @flowblade/sql-tag@0.6.0

## 0.37.1

### Patch Changes

- [#1599](https://github.com/belgattitude/flowblade/pull/1599) [`267be0e`](https://github.com/belgattitude/flowblade/commit/267be0ea5eba5a0f1daae5acb868a3d7fed6c82f) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix the column model of a result with a `__proto__` column on Deno: the model left the column out while Deno's row objects contain the key. The model now follows the runtime (Node and Bun ignore the assignment, Deno creates the key).

## 0.37.0

### Minor Changes

- [#1594](https://github.com/belgattitude/flowblade/pull/1594) [`f203cc5`](https://github.com/belgattitude/flowblade/commit/f203cc529dc5569d259df6e120c5dc89ce4f069d) Thanks [@belgattitude](https://github.com/belgattitude)! - New `QColumnModel` in `@flowblade/core`: an immutable, ordered description of the columns of a query, shared by the consumers (a data grid, a schema validation, an OpenAPI document...). The previous `QColumnModel` was unused and not exported.
  
  - A `QColumn` has an `id`, a `type` (`QColumnType`: string, number, boolean, bigint, decimal, date, time, datetime, interval, uuid, binary, json, enum, array, object, map, union, unknown), `nullable` (`undefined` when unknown), `source` (SQL type and type id), `meta` and the presentation hints grouped in `display` (`label`, `description`, `sortable`, `filterable`, `hidden`, `width`, `minWidth`, `maxWidth`, `align`).
  - The `type` says what the values are, `as` (and `format`) how they are represented once delivered (a datetime as a string, a `Date` or a number, a bigint as a string or a bigint...). `getColumnJsType()` follows it and `withRepresentations()` replaces it for the whole model, nested types included.
  - `QColumnModel.from()` creates a model with string shorthands for the simple types, `getColumn()`, `pick()`, `omit()` and `with()` (the `display` patches are merged) return what you expect. Columns are copied and deeply frozen, and exposed with deeply readonly types (`QReadonlyColumn`).
  - `QMeta.columnModel` (also the `columnModel` constructor param, `withColumnModel()` and `QMetaJsonifiable.columnModel`) holds the result columns as a `QColumnModel`. `QResult.map()` clears it, pass a replacement model as its second argument. `QMeta.withSpan()` now keeps the name. `QMetaSqlSpan.columns` and `QMetaSqlColumn` are deprecated, and the `cm` constructor param is a deprecated alias of `columnModel`.
  
  `@flowblade/source-duckdb`:
  
  - `DuckdbDatasource.query()` (and the methods running it) sets `meta.columnModel` from the result, also when there is no row. The new `includeColumns` option (default `true`), per query or in `defaultOptions.query`, skips it. `stream()` doesn't return a `QMeta`, it has no result model. Types `DuckdbQueryOptions` and `DuckdbDatasourceDefaultOptions` are exported.
  - `DuckdbDatasource.getColumnModel(query)` describes the columns of a query without reading rows (the query is prepared, and a `SELECT` is also described to infer `nullable`: `true` when DuckDB says so, or for a query with an outer join, otherwise unknown, `includeNullable: false` skips the extra statement).
  - `getColumnModel()` is tracked in a transaction like a query, resolves the type of a bound parameter used as a column (keeping the names of the query, from one `DESCRIBE`, and a `;` before a trailing comment is handled), never generates a duplicate column id and checks the abort signal before returning.
  - `createDuckdbColumnModel()` and `duckdbTypeToColumnType()` map DuckDB types (nested ones included) to `QColumnType`: dates, times and datetimes are strings in the `duckdb` format, FLOAT and DOUBLE are `number` with `nonFinite: "string"`, a tuple is `unknown`.

### Patch Changes

- Updated dependencies [[`f203cc5`](https://github.com/belgattitude/flowblade/commit/f203cc529dc5569d259df6e120c5dc89ce4f069d)]:
  - @flowblade/core@0.13.0

## 0.36.3

### Patch Changes

- [#1591](https://github.com/belgattitude/flowblade/pull/1591) [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03) Thanks [@belgattitude](https://github.com/belgattitude)! - `@flowblade/core/datasource` exports helpers to implement a datasource: `getErrorMessage`, `combineSignals`, `createQueryFailure`, `createStreamError`, `createSpanLogger`, `createSavepointName` and `isDriverTransactionConflict`. The Kysely, Knex and DuckDB datasources use them instead of their own copies, no behavior change except that a thrown string is now kept as the error message by Knex and Kysely (it was "Unknown error").

- [#1591](https://github.com/belgattitude/flowblade/pull/1591) [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03) Thanks [@belgattitude](https://github.com/belgattitude)! - JSDoc fixes (misplaced and missing docs in the adapters and `QMeta`). `source-knex` no longer copies the query bindings twice per query. `source-duckdb` resolves the connection lock state once per query instead of three times.
- Updated dependencies [[`4f03e26`](https://github.com/belgattitude/flowblade/commit/4f03e267ea965264eefbd29a3c4a86a290efde73), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03)]:
  - @flowblade/core@0.12.0

## 0.36.2

### Patch Changes

- Updated dependencies [[`36cda40`](https://github.com/belgattitude/flowblade/commit/36cda40d8dbcc4f23e6a51ac5b4c89debd4231a9), [`36cda40`](https://github.com/belgattitude/flowblade/commit/36cda40d8dbcc4f23e6a51ac5b4c89debd4231a9)]:
  - @flowblade/core@0.11.0
  - @flowblade/sql-tag@0.5.2

## 0.36.1

### Patch Changes

- [#1545](https://github.com/belgattitude/flowblade/pull/1545) [`b1f9ac4`](https://github.com/belgattitude/flowblade/commit/b1f9ac4325b3e8cdc6e7b9b6c3ed3421b3dc395a) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to logtape to "@logtape/logtape": "^2.4.3"

## 0.36.0

### Minor Changes

- [#1538](https://github.com/belgattitude/flowblade/pull/1538) [`b423e18`](https://github.com/belgattitude/flowblade/commit/b423e18c10103fe38322813f184214adf7bc3c52) Thanks [@belgattitude](https://github.com/belgattitude)! - Support DuckDB 2.0.1 (`@duckdb/node-api` `2.0.1-r.1`).
  
  `@flowblade/sqlduck`:
  
  - The generated `DuckSessionSettings` and `DuckGlobalSettings` types now match DuckDB 2.0.1.
    - Added: `http_retry_quota_throttled`, `http_retry_throttled_wait_ms`, `logging_sink`, `parquet_can_have_nan` and `parquet_use_page_index`.
    - Removed: `delim_join_as_cte`, `error_on_division_by_zero`, `experimental_metadata_reuse`, `force_column_metadata_reuse`, `legacy_disable_null_type`, `logging_storage`, `regex_match_operator_semantics` and `table_function_identifier_conversion`.
  - Every setting with a machine-independent default now documents it with a JSDoc `@default` tag.

## 0.35.0

### Minor Changes

- [#1514](https://github.com/belgattitude/flowblade/pull/1514) [`20a0c9b`](https://github.com/belgattitude/flowblade/commit/20a0c9b1b77ae1101109a87c441ce53ad7e36b82) Thanks [@belgattitude](https://github.com/belgattitude)! - Add `QErrors.DomainRollback` for expected domain rejections that must abort a transaction, separate from unexpected callback and database failures. The non-throwing `transaction()` reports `DOMAIN_ROLLBACK` with the stable `reason`, serializable `details`, and original error as `cause`. `transactionOrThrow()` rethrows the same error instance, so application subclasses remain usable with `instanceof` when their constructors are shared. Across duplicate package copies or realms, use `instanceof QErrors.DomainRollback`; custom subclass constructors are not shared.
  
  ```typescript
  import { QErrors } from "@flowblade/core";
  
  class OutOfStockError extends QErrors.DomainRollback {
    override readonly name = "OutOfStockError";
  
    constructor(
      readonly productId: number,
      options?: ErrorOptions
    ) {
      super("OUT_OF_STOCK", { ...options, details: { productId } });
    }
  }
  
  // Return-style: inspect the transaction error code.
  const { data, error } = await ds.transaction(async (tx) => {
    const { data: order } = await tx.queryOneOrThrow(createOrder);
    if (order.stock < 1) {
      throw new OutOfStockError(order.id);
    }
    await tx.queryOrThrow(decrementStock(order.id));
    return order.id;
  });
  
  if (error?.code === "DOMAIN_ROLLBACK") {
    // reason/details are available on the transaction error.
    console.log(error.reason, error.details);
    // The original custom class is retained at runtime.
    if (error.cause instanceof OutOfStockError) {
      console.log(error.cause.productId);
    }
  } else if (error) {
    // Other transaction failures are not domain rejections.
    throw error.cause;
  } else {
    console.log(data); // committed
  }
  
  // Exception-style: transactionOrThrow() rethrows the same instance.
  try {
    await ds.transactionOrThrow(async () => {
      throw new OutOfStockError(7);
    });
  } catch (error) {
    if (error instanceof OutOfStockError) {
      console.log(error.productId);
    } else {
      throw error;
    }
  }
  ```
  
  Keep `details` serializable if results cross a process boundary. In `transaction()` results, `cause` is runtime-only and may be absent after serialization; `reason` and `details` are the portable classification.

- [#1514](https://github.com/belgattitude/flowblade/pull/1514) [`20a0c9b`](https://github.com/belgattitude/flowblade/commit/20a0c9b1b77ae1101109a87c441ce53ad7e36b82) Thanks [@belgattitude](https://github.com/belgattitude)! - Narrow the `transaction()` result to the exported `TransactionQError` union. Checking its `code` now narrows transaction-specific fields; the `DOMAIN_ROLLBACK` variant has `reason`, `details`, and an optional typed `QErrors.DomainRollback` cause. The generic `QError` type remains broad.
  
  ```typescript
  const { data, error } = await ds.transaction(async (tx) => {
    await tx.queryOrThrow(query);
    return "committed";
  });
  
  if (error?.code === "DOMAIN_ROLLBACK") {
    console.log(error.reason, error.details);
    // `cause` is runtime-only and may be absent from deserialized results.
  } else if (error?.code === "TRANSACTION_CONFLICT") {
    // A transient conflict may be retried according to transaction options.
  } else if (error) {
    // ROLLED_BACK, TRANSACTION_FAILED, or ABORTED.
    console.error(error.code, error.cause);
  } else {
    console.log(data);
  }
  ```
  
  This is a type-level refinement of the transaction result. Runtime transaction behavior and the meaning of the existing error codes are unchanged.

- [#1514](https://github.com/belgattitude/flowblade/pull/1514) [`20a0c9b`](https://github.com/belgattitude/flowblade/commit/20a0c9b1b77ae1101109a87c441ce53ad7e36b82) Thanks [@belgattitude](https://github.com/belgattitude)! - Add discriminated query error types: `query()` returns `QueryQError`, and `queryOne()` returns `QueryOneQError`. Checking `error.code` narrows query failures, aborts, and multiple-row errors without changing the broad `QError` type. An `ABORTED` error is an `AbortedQError`; its `cause` remains `unknown` because `AbortSignal.reason` can be any JavaScript value. `QResult.map()` preserves the original variants and adds `MapFailedQError`.
  
  ```typescript
  const { error } = await ds.query(query, { signal });
  if (error?.code === "ABORTED") {
    // error is AbortedQError. Do not assume its cause is an Error or DOMException.
    console.log(error.cause);
  }
  
  const one = await ds.queryOne(query, { signal });
  if (one.error?.code === "TOO_MANY_RESULTS") {
    // QueryOneQError discriminates this from a query failure or abort.
    console.log(one.error.cause);
  }
  
  const mapped = one.map((row) => ({ id: String(row.id) }));
  if (mapped.error?.code === "ABORTED") {
    // Abort narrowing is retained after map().
    console.log(mapped.error.cause);
  }
  ```
  
  The thrown `QErrors.Aborted` wrapper and runtime abort behavior are unchanged; the original signal reason is still available as `cause`.

### Patch Changes

- Updated dependencies [[`c0f25c3`](https://github.com/belgattitude/flowblade/commit/c0f25c31bfdee8e95ff5bc567a2b6fcaa1512bbc), [`20a0c9b`](https://github.com/belgattitude/flowblade/commit/20a0c9b1b77ae1101109a87c441ce53ad7e36b82), [`c0f25c3`](https://github.com/belgattitude/flowblade/commit/c0f25c31bfdee8e95ff5bc567a2b6fcaa1512bbc), [`20a0c9b`](https://github.com/belgattitude/flowblade/commit/20a0c9b1b77ae1101109a87c441ce53ad7e36b82), [`20a0c9b`](https://github.com/belgattitude/flowblade/commit/20a0c9b1b77ae1101109a87c441ce53ad7e36b82)]:
  - @flowblade/core@0.10.0

## 0.34.0

### Minor Changes

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - Add DuckDB transactions: `transaction()` (returns a QResult) and `transactionOrThrow()`, like the Kysely datasource.
  
  - The transaction holds the connection: the queries and streams of the datasources sharing the connection wait for it to end, and it waits for the running ones before beginning (aborting with `signal` stops waiting).
  - DuckDB aborts the transaction on any failed query and would silently roll back on commit: after a failed query (ie: `tx.query()` or a caught `tx.queryOrThrow()`), the transaction is rolled back with a `TRANSACTION_FAILED` error.
  - Supports `accessMode: "read only"`, DuckDB has no isolation levels nor nested transactions.
  
  Core: `runTransaction()` returns an `ABORTED` error (rather than `TRANSACTION_FAILED`) when aborted while beginning, ie: waiting for a connection.

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - BREAKING: drop DuckDB 1.x, the `@duckdb/node-api` peer dependency is now `^2.0.0-r.1` (was `^1.5.6-r.1 || ^2.0.0-r.1`). See the upgrade guides.

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - Share the DuckDB transaction lock with the code using the connection directly.
  
  - `@flowblade/source-duckdb`: add `withConnectionLock(connection, fn, { signal })`, a `DuckdbDatasource` transaction on the same connection doesn't begin while `fn` runs. Reentrant, and in a transaction callback `fn` runs in the transaction (an error then prevents the commit).
  - In a transaction callback, the queries of the other datasources on the same connection now run in the transaction (they waited forever before), beginning a transaction while the connection is held by the async context fails rather than waiting forever.
  - The queries of a transaction datasource kept after the end of its callback fail ("The transaction has ended"), rather than running outside of the transaction or in another one.
  - `@flowblade/sqlduck`: the loads (`toTable()`, `DuckTableLoader`), the managers queries, `DuckMemory` and the session settings take part in the transactions.

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - Add transaction conflicts and retries.
  
  - New `TRANSACTION_CONFLICT` error code and `QErrors.TransactionConflict` (409): the transaction conflicts with a concurrent one (serialization failure, deadlock), thrown by `transactionOrThrow()`.
  - New `retry` option: `ds.transaction(fn, { retry: { maxRetries: 3 } })` runs the transaction again on conflict (exponential backoff with jitter by default: 25-50ms, 50-100ms, 100-200ms... up to 500ms-1s, or `delayMs`), the transaction span gets `retries`.
  - `@flowblade/source-kysely`: recognizes the Postgres ("40001", "40P01"), SQL Server (1205, 3960) and MySQL (1213) conflicts, the new `isTransactionConflict` param replaces the detection.
  - `@flowblade/source-duckdb`: recognizes the DuckDB conflicts ("TransactionContext Error: ... conflict").
  - `@flowblade/core`: `runTransaction()` takes `isConflictError` and `onRetry`, and `TransactionBeginContext.assertActive()` rejects the queries of a transaction datasource used after its callback ended.

- [#1502](https://github.com/belgattitude/flowblade/pull/1502) [`a7def54`](https://github.com/belgattitude/flowblade/commit/a7def54ef0a4e635cc3382b7b1d60bc4512978c2) Thanks [@belgattitude](https://github.com/belgattitude)! - Set the transaction retry policy in the datasource constructors, and configure the backoff jitter.
  
  ```typescript
  import { createExponentialBackoff } from "@flowblade/core";
  
  const ds = new KyselyDatasource({
    connection: db,
    defaultOptions: {
      transaction: {
        retry: {
          maxRetries: 3,
          // 0-100ms, 0-200ms then 0-400ms
          delayMs: createExponentialBackoff({
            initialDelayMs: 100,
            maxDelayMs: 2000,
            jitter: "full",
          }),
        },
      },
    },
  });
  ```
  
  - New `defaultOptions.transaction.retry` datasource param (`TransactionDefaultOptions`), used by `transaction()` and `transactionOrThrow()`: the `retry` fields passed per transaction win (ie: `{ maxRetries: 0 }` disables the retries, a per transaction `maxRetries` keeps the default `delayMs`).
  - `@flowblade/core`: new `createExponentialBackoff({ initialDelayMs, maxDelayMs, jitter })` retry delay factory (defaults: 50ms, 1s, `"equal"`), `jitter` is `"equal"` (half of the delay is random), `"full"` (the whole delay) or `"none"`. `runTransaction()` takes a `defaultRetry` param.

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - Transaction fixes.
  
  - `@flowblade/core`: an aborted transaction no longer waits for `begin` (ie: a connection of an exhausted pool, a lock): it returns "ABORTED" at once, a transaction begun after the abort is rolled back and the callback never runs.
  - `@flowblade/source-kysely`: `tx.stream()` runs in the transaction even with a query built with `ds.queryBuilder` (it used the builder connection, outside the transaction).
  - `@flowblade/source-duckdb`: only the known DuckDB conflict messages are reported as "TRANSACTION_CONFLICT" (not a constraint violation on a key containing "conflict"), the connection lock is released even when closing a stream fails. Add `isInConnectionTransaction(conn)`.
  - `@flowblade/sqlduck`: the loads run in a `DuckdbDatasource` transaction callback skip their checkpoints (DuckDB can't checkpoint in a transaction, the transaction failed).

### Patch Changes

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - A failed query in a transaction is never committed, even when handled by the callback (ie: `tx.query()` never throws, or a caught `tx.queryOrThrow()`): the transaction is rolled back with a `TRANSACTION_FAILED` error, the first query error as `cause`.
  
  Most databases abort the transaction on error and silently roll back on commit (ie: Postgres, DuckDB), the transaction would otherwise be reported as committed.
  
  `runTransaction()` handles it for all the datasources: `begin` receives a `TransactionBeginContext` with `onQueryFailed()`, to call (like `addSpan()`) for each failed query of the transaction datasource.

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - Transactions wait for the queries not awaited by the callback, and log in core.
  
  - A query started in the callback but not awaited (a bug) now always ends before the commit or rollback, rather than racing it.
  - `@flowblade/core`: `TransactionBeginContext.trackQuery()` (for the datasources to report their queries), and `runTransaction()` logs the transactions with its `log: { logger, source }` param (begin, retries, result), the datasources no longer duplicate it.
  - `@flowblade/source-duckdb`: a query waiting for a transaction on its connection no longer counts the wait in its span `timeMs`, the wait is logged ("waited {lockWaitMs}ms for a transaction").

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - Transaction race fixes.
  
  - `@flowblade/core`: a transaction aborted by the synchronous part of `begin` is rolled back once (it was rolled back twice).
  - `@flowblade/source-duckdb`: a `withConnectionLock()` callback run in a transaction callback is waited for before the commit or rollback, even when not awaited (it could run after the transaction ended, outside of it).

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - Add savepoints, the `onFailedQuery` option and a default transaction datasource type.
  
  - `@flowblade/source-kysely`: `tx.savepoint()` / `tx.savepointOrThrow()`, a part of the transaction rolled back alone (when the callback throws or a query failed in it, unless `onFailedQuery` is "commit": the savepoint is then released), the transaction goes on. `tx.savepointOrThrow()` rethrows after rolling back the savepoint: catch the error for the transaction to go on. Nested savepoints are supported, SQL Server savepoints end with the transaction (no RELEASE).
  - New `onFailedQuery: "rollback" | "commit"` transaction option: "commit" commits after a failed query handled by the callback, for SQL Server or MySQL (a conflict is never committed). Not available on DuckDB, which always aborts the transaction on a failed query.
  - `@flowblade/core`: `TransactionalDatasourceInterface` defaults its transaction datasource to the new `TransactionDatasourceInterface`, add `TransactionSavepointInterface`, `runSavepoint()` and the `savepoint` span (`QMetaSavepointSpan`).
- Updated dependencies [[`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`a7def54`](https://github.com/belgattitude/flowblade/commit/a7def54ef0a4e635cc3382b7b1d60bc4512978c2), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`a7def54`](https://github.com/belgattitude/flowblade/commit/a7def54ef0a4e635cc3382b7b1d60bc4512978c2), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db)]:
  - @flowblade/core@0.9.0

## 0.33.1

### Patch Changes

- [#1498](https://github.com/belgattitude/flowblade/pull/1498) [`6508565`](https://github.com/belgattitude/flowblade/commit/65085659d912b2183abf91aef2137bb5a8608775) Thanks [@belgattitude](https://github.com/belgattitude)! - Deprecate `QResult.getOrThrow()`, use the datasource throwing methods instead (they throw the same errors and support the `defaultOptions` error factories):
  
  - `ds.queryOrThrow(query)` instead of `(await ds.query(query)).getOrThrow()`
  - `ds.queryOneOrThrow(query, { defaultValue: null })` instead of `(await ds.queryOne(query)).getOrThrow()`
  
  Add `getDataOrThrow(result, factories)` to `@flowblade/core/datasource`, used by the datasources to implement `queryOrThrow()`.
- Updated dependencies [[`6508565`](https://github.com/belgattitude/flowblade/commit/65085659d912b2183abf91aef2137bb5a8608775)]:
  - @flowblade/core@0.8.0

## 0.33.0

### Minor Changes

- [#1456](https://github.com/belgattitude/flowblade/pull/1456) [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46) Thanks [@belgattitude](https://github.com/belgattitude)! - The throwing methods accept error factories (except `stream()`). `QResult.getOrThrow()` accepts `onError` / `onTooManyResults`, in the same style as `queryOneOrThrow()`. Each factory receives the default error (ie: `QErrors.QueryFailed`), useful as `cause`.
  
  - `onTooManyResults({ error, rowCount, meta })`: the result has more than one row (`queryOne()` results).
  - `onError({ error, qError, meta })`: the other failures, ie: the query failed (`"QUERY_FAILED"`, `"ABORTED"`) or the `map()` transform threw. Switch on `qError.code` if needed.
  
  ```typescript
  import { HttpInternalServerError } from "@httpx/exception";
  
  const row = (await ds.queryOne(query)).getOrThrow({
    onError: ({ error }) => new HttpInternalServerError({ cause: error }),
    onTooManyResults: ({ error, rowCount }) =>
      new HttpInternalServerError({
        message: `Expected one row, got ${rowCount}`,
        cause: error,
      }),
  });
  ```
  
  `queryOrThrow()` and `queryOneOrThrow()` accept an `onError` factory too, per query or as datasource defaults (`defaultOptions.queryOrThrow` / `defaultOptions.queryOneOrThrow`). All the throwing methods share the same factories:
  
  | Method | Factories | Datasource defaults |
  | --- | --- | --- |
  | `queryOrThrow()` | `onError` | `defaultOptions.queryOrThrow` |
  | `queryOneOrThrow()` | `onError`, `onNoResult`, `onTooManyResults` | `defaultOptions.queryOneOrThrow` |
  | `QResult.getOrThrow()` | `onError`, `onTooManyResults` |  |
  
  ```typescript
  import { HttpGatewayTimeout, HttpInternalServerError } from "@httpx/exception";
  
  const onError = ({ error, qError }) =>
    qError.code === "ABORTED"
      ? new HttpGatewayTimeout({ cause: error })
      : new HttpInternalServerError({ cause: error });
  
  const ds = new DuckdbDatasource({
    connection: duckdb,
    defaultOptions: {
      queryOrThrow: { onError },
      queryOneOrThrow: { onError },
    },
  });
  ```
  
  Passing a function receiving the `QError` to `getOrThrow()` still works: `result.getOrThrow((qErr) => new Error(qErr.message))`.
  
  New types: `QErrorFactory`, `QGetOrThrowErrorFactories` and `QueryOrThrowOptions`.

- [#1456](https://github.com/belgattitude/flowblade/pull/1456) [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46) Thanks [@belgattitude](https://github.com/belgattitude)! - Consistent errors: every `QError` has a `code`, and every throwing method throws an error from the `QErrors` namespace, usable with `instanceof` and carrying a suggested http `statusCode`. See the `UPGRADE.md` of each package to migrate.
  
  | `QError.code` | Thrown error (`*OrThrow()`, `stream()`, `getOrThrow()`) | `statusCode` |
  | --- | --- | --- |
  | `QUERY_FAILED` (driver error as `cause`) | `QErrors.QueryFailed`, message prefixed with `"Query failed: "` | 500 |
  | `ABORTED` (abort reason as `cause`) | `QErrors.Aborted`, message prefixed with `"Query aborted: "` | 504 on timeout, 499 otherwise |
  | `TOO_MANY_RESULTS` | `QErrors.TooManyResults` | 500 |
  | `MAP_FAILED` (`map()` transform error as `cause`) | `Error` |  |
  
  `queryOneOrThrow()` also throws `QErrors.NoResult` (404) when there's no row.
  
  ```typescript
  import { QErrors } from "@flowblade/source-duckdb";
  
  // Results: switch over the error code
  const { data, error } = await ds.query(query, {
    signal: AbortSignal.timeout(5_000),
  });
  if (error) {
    switch (error.code) {
      case "ABORTED":
        // error.cause is the abort reason, ie: a TimeoutError
        break;
      case "QUERY_FAILED":
        // error.cause is the driver error
        break;
    }
  }
  
  // Throwing methods: use instanceof
  try {
    await ds.queryOrThrow(query, { signal: AbortSignal.timeout(5_000) });
  } catch (e) {
    if (e instanceof QErrors.Aborted) {
      // e.statusCode === 504
    }
    throw e;
  }
  ```
  
  `queryOne().getOrThrow()` and `queryOneOrThrow()` now throw the same errors, except when there's no row (`null` vs `QErrors.NoResult`).
  
  `QResult.isOk()` and `QResult.isError()` are now type guards, narrowing `data` and `error` like checking `error`:
  
  ```typescript
  const result = await ds.query(query);
  if (result.isError()) {
    // result.error: QError, result.data: undefined
    return console.error(result.error.code);
  }
  // result.data: Row[]
  ```
  
  Breaking changes:
  
  - `QError.code` is required: QErrors built by hand (ie: tests, custom datasources) must set it, and `toJsonifiable()` includes it.
  - `QResult.getOrThrow()` throws `QErrors.QueryFailed` / `QErrors.Aborted` (messages prefixed with `"Query failed: "` / `"Query aborted: "`) rather than a plain `Error`, and the `QErrors.TooManyResults` cause itself.
  - `queryOrThrow()` throws `QErrors.Aborted` with a `"Query aborted: "` message when aborted, and `stream()` errors are prefixed with `"Query failed: "` / `"Query aborted: "`.
  - `@flowblade/source-kysely`: the `cause` of an aborted query is the abort reason (`signal.reason`) rather than the dialect error.
  - `QResult.isError` is a method rather than an arrow function property: unbound uses (ie: `const { isError } = result`) must call it on the result.

- [#1456](https://github.com/belgattitude/flowblade/pull/1456) [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46) Thanks [@belgattitude](https://github.com/belgattitude)! - Add `queryOne()` and `queryOneOrThrow()` to datasources, for queries expecting a single row. More than one row is always an error, protecting against a missing condition or broken data integrity.
  
  | Method | No row | One row | More than one row | Query failure |
  | --- | --- | --- | --- | --- |
  | `queryOne()` | `data: null` | `data: row` | `error.code: "TOO_MANY_RESULTS"` | `error.code: "QUERY_FAILED"` / `"ABORTED"` |
  | `queryOneOrThrow()` | throws `QErrors.NoResult` (or returns `defaultValue`) | `data: row` | throws `QErrors.TooManyResults` | throws `QErrors.QueryFailed` / `QErrors.Aborted` |
  
  #### `queryOne()`, never throws
  
  Like `query()` returns `[]`, an empty result isn't an error: `data` is `null`.
  
  ```typescript
  import { DuckdbDatasource, sql } from "@flowblade/source-duckdb";
  
  const query = sql<{ id: number }>`SELECT id FROM product WHERE id = ${id}`;
  
  const { data: product, error } = await ds.queryOne(query);
  if (error) {
    // error.code: "QUERY_FAILED", "ABORTED" or "TOO_MANY_RESULTS"
    throw new Error(error.message, { cause: error.cause });
  }
  if (product === null) {
    // not found, ie: return a 404
  }
  ```
  
  #### `queryOneOrThrow()`, the row must exist
  
  ```typescript
  import { QErrors } from "@flowblade/source-duckdb";
  import { HttpNotFound } from "@httpx/exception";
  
  // Throws QErrors.NoResult or QErrors.TooManyResults
  const { data: product, meta } = await ds.queryOneOrThrow(query);
  
  // Return a default value when there's no row (ie: default settings)
  const { data: settings } = await ds.queryOneOrThrow(settingsQuery, {
    defaultValue: defaultSettings,
  });
  
  // Throw your own error
  const { data: brand } = await ds.queryOneOrThrow(brandQuery, {
    onNoResult: ({ error }) =>
      new HttpNotFound({ message: `Brand ${id} not found`, cause: error }),
  });
  
  // Or recognize the flowblade errors
  try {
    await ds.queryOneOrThrow(query);
  } catch (e) {
    if (e instanceof QErrors.TooManyResults) {
      console.error(`Expected one row, got ${e.rowCount}`);
    }
    throw e;
  }
  ```
  
  #### Datasource defaults
  
  The error factories can be set once per datasource with `defaultOptions`, keyed by method name (per query options win):
  
  ```typescript
  import { HttpInternalServerError, HttpNotFound } from "@httpx/exception";
  
  const ds = new DuckdbDatasource({
    connection: duckdb,
    defaultOptions: {
      // Used by queryOneOrThrow() only, queryOne() never throws
      queryOneOrThrow: {
        // onError: ({ error }) => ..., for query failures
        onNoResult: ({ error }) =>
          new HttpNotFound({ message: "Resource not found", cause: error }),
        onTooManyResults: ({ error, rowCount }) =>
          new HttpInternalServerError({
            message: `Expected one row, got ${rowCount}`,
            cause: error,
          }),
      },
    },
  });
  ```
  
  #### `QErrors`
  
  `QErrors.NoResult` and `QErrors.TooManyResults` (along with `QErrors.QueryFailed` and `QErrors.Aborted`, see the query errors changeset) are exported under the `QErrors` namespace (from `@flowblade/core`, re-exported by `@flowblade/source-duckdb` and `@flowblade/source-kysely`), usable with `instanceof` and as types. They carry a suggested http `statusCode` (404 and 500), recognized by http error helpers such as `isErrorWithErrorStatusCode()` from `@httpx/exception`.
  
  #### Notes
  
  - The SQL is never rewritten (no `LIMIT` added, unsupported by SQL Server), so checking the row count costs nothing on the happy path. All rows are fetched though: when the query isn't constrained by a unique key, bound it to 2 rows.
  - Row counts other than one are logged with LogTape: more than one row as a warning, no row at debug level (often an expected outcome).

### Patch Changes

- Updated dependencies [[`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46), [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46), [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46), [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46), [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46), [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46)]:
  - @flowblade/core@0.7.0

## 0.32.0

### Minor Changes

- [#1443](https://github.com/belgattitude/flowblade/pull/1443) [`d2870ed`](https://github.com/belgattitude/flowblade/commit/d2870ede1cb82381babf1783e4114b5317e06c2c) Thanks [@belgattitude](https://github.com/belgattitude)! - Support `@duckdb/node-api` 2.0, peer dependency is now `^1.5.6-r.1 || ^2.0.0-r.1`.
  
  - source-duckdb: `stream()` closes the DuckDB result when the stream is left early (break / return / failure). Since DuckDB 2.0, an unfinished streaming result blocks the connection from running another query.
  - sqlduck: `attachOrReplace()` with `runDetachIfAttachOrReplaceFailWithAlreadyAttached` recognizes the DuckDB 2.0 "Unique file handle conflict" error, now reported as `Resource In Use Error` instead of `Binder Error`.
  - sqlduck: the `TIMESTAMP_TZ_NS` type added in DuckDB 2.0 is reported as unsupported by the column converters.

## 0.31.2

### Patch Changes

- [`d79bf55`](https://github.com/belgattitude/flowblade/commit/d79bf551ff14db7b6adbcc57c297e7e9b7ad7233) Thanks [@belgattitude](https://github.com/belgattitude)! - An aborted `query()` or `stream()` always reports the abort reason (ie: `AbortError`, `TimeoutError`) as error `cause`.
  
  With `@duckdb/node-api` 1.5.6-r.2, the interrupt can make DuckDB fail before the abort check, the cause was then the DuckDB `INTERRUPT` error. The error message is unchanged, non-abort failures still keep the DuckDB error as `cause`.

## 0.31.1

### Patch Changes

- [#1438](https://github.com/belgattitude/flowblade/pull/1438) [`b1d4d53`](https://github.com/belgattitude/flowblade/commit/b1d4d53abb4c25fbde06c012005c4c09bc434817) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with latest dx, no code change
- Updated dependencies [[`b1d4d53`](https://github.com/belgattitude/flowblade/commit/b1d4d53abb4c25fbde06c012005c4c09bc434817)]:
  - @flowblade/core@0.6.1
  - @flowblade/sql-tag@0.5.1

## 0.31.0

### Minor Changes

- [#1433](https://github.com/belgattitude/flowblade/pull/1433) [`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24) Thanks [@belgattitude](https://github.com/belgattitude)! - Keep the driver error as cause, support aborting queries and require Node.js `>=22.18.0`.
  
  - `query()` failures keep the original DuckDB error as `error.cause`, `queryOrThrow()` rethrows with it as error `cause`.
  - `query()` accepts an abort `signal`: an aborted query is interrupted on the connection (`connection.interrupt()`) and returns an error result, an already aborted signal doesn't run the query.
  - The error log uses a logtape placeholder (`Query "{queryName}" failed: {errorMessage}`), a DuckDB message containing `{...}` (ie: struct literals) is no longer read as a placeholder. The rendered message is unchanged.
  - Implement `stream()` (was throwing "Not implemented yet"): rows are streamed chunk by chunk from DuckDB and converted like `query()` results. It supports early exit (`break`), the abort `signal` (an aborted stream always throws, never ends as if complete) and logs like `query()` (`Streaming query "{queryName}" executed in {timeMs}ms, streamed {affectedRows} row(s)`). The `chunkSize` option is ignored, DuckDB uses its own chunk size.
  - Log properties now include `method` (`"query"` or `"stream"`).
  - New `logParams` datasource option (default `true`): set it to `false` to leave the query params out of the logs when they might contain sensitive data. Params stay available in the result meta.
  - Require Node.js `>=22.18.0` (was `>=20.9.0`), aligned with `@flowblade/core`.

### Patch Changes

- Updated dependencies [[`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24), [`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24)]:
  - @flowblade/core@0.6.0
  - @flowblade/sql-tag@0.5.0

## 0.30.4

### Patch Changes

- [#1426](https://github.com/belgattitude/flowblade/pull/1426) [`f6feeff`](https://github.com/belgattitude/flowblade/commit/f6feeff1fb3cbb4db2cce8a9b6c1b03e74466984) Thanks [@belgattitude](https://github.com/belgattitude)! - Apply the new shared lint rules (no non-null assertions, no explicit any, exhaustive switches, unused vars...).
  
  - `QResult.map` on a success result whose `data` is `undefined` now returns the error `"mapper: no rows to map"` (was a raw `TypeError` message). Empty results (`[]`) are not affected and still map to `[]`.
  - `queryOrThrow` in `source-duckdb` and `source-kysely` now relies on `QResult.getOrThrow`, error message is unchanged.
  - `sqlduck`: `rowsToColumnsChunks` iterates keys with `for...of`, measured ~7% faster on wide (26 columns) rows.
- Updated dependencies [[`ccef41f`](https://github.com/belgattitude/flowblade/commit/ccef41f2d7ecdef56f06cb9c025804f09c946b4d), [`f6feeff`](https://github.com/belgattitude/flowblade/commit/f6feeff1fb3cbb4db2cce8a9b6c1b03e74466984)]:
  - @flowblade/core@0.5.1
  - @flowblade/sql-tag@0.4.2

## 0.30.3

### Patch Changes

- [#1350](https://github.com/belgattitude/flowblade/pull/1350) [`73ba5db`](https://github.com/belgattitude/flowblade/commit/73ba5dbac9b72d7700ceb14889b83513da7ba615) Thanks [@belgattitude](https://github.com/belgattitude)! - Update `@logtape/logtape` to `^2.4.0` (latest)
- Updated dependencies [[`73ba5db`](https://github.com/belgattitude/flowblade/commit/73ba5dbac9b72d7700ceb14889b83513da7ba615)]:
  - @flowblade/core@0.5.0

## 0.30.2

### Patch Changes

- [#1411](https://github.com/belgattitude/flowblade/pull/1411) [`489125f`](https://github.com/belgattitude/flowblade/commit/489125fd0bf82e9869082f281675d43057327a26) Thanks [@belgattitude](https://github.com/belgattitude)! - Relint code for best practices
- Updated dependencies [[`489125f`](https://github.com/belgattitude/flowblade/commit/489125fd0bf82e9869082f281675d43057327a26)]:
  - @flowblade/core@0.4.3
  - @flowblade/sql-tag@0.4.1

## 0.30.1

### Patch Changes

- [#1395](https://github.com/belgattitude/flowblade/pull/1395) [`b4c728a`](https://github.com/belgattitude/flowblade/commit/b4c728ab8dccac395700a60da494957228817258) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to latest
- Updated dependencies [[`b4c728a`](https://github.com/belgattitude/flowblade/commit/b4c728ab8dccac395700a60da494957228817258)]:
  - @flowblade/core@0.4.2

## 0.30.0

### Minor Changes

- [#1392](https://github.com/belgattitude/flowblade/pull/1392) [`69aa44a`](https://github.com/belgattitude/flowblade/commit/69aa44a23d963f725f81d44c2c48958ac85c8fdf) Thanks [@belgattitude](https://github.com/belgattitude)! - Support @duckdb/node-api 1.5.6-r.1

## 0.29.1

### Patch Changes

- [#1390](https://github.com/belgattitude/flowblade/pull/1390) [`d92d2a6`](https://github.com/belgattitude/flowblade/commit/d92d2a6b94028ef2571d9ef7b42055f1db8d5089) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to latest 2.3.9
- Updated dependencies [[`d92d2a6`](https://github.com/belgattitude/flowblade/commit/d92d2a6b94028ef2571d9ef7b42055f1db8d5089)]:
  - @flowblade/core@0.4.1

## 0.29.0

### Minor Changes

- [#1385](https://github.com/belgattitude/flowblade/pull/1385) [`55b813c`](https://github.com/belgattitude/flowblade/commit/55b813c92b8b92aa85f66663808b355ef70fff48) Thanks [@belgattitude](https://github.com/belgattitude)! - Move to esm only

### Patch Changes

- Updated dependencies [[`55b813c`](https://github.com/belgattitude/flowblade/commit/55b813c92b8b92aa85f66663808b355ef70fff48)]:
  - @flowblade/core@0.4.0
  - @flowblade/sql-tag@0.4.0

## 0.28.3

### Patch Changes

- [#1381](https://github.com/belgattitude/flowblade/pull/1381) [`582dfa1`](https://github.com/belgattitude/flowblade/commit/582dfa190ba73e340b1fec96800ba4f85c20cb44) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to 2.3.8

## 0.28.2

### Patch Changes

- [#1372](https://github.com/belgattitude/flowblade/pull/1372) [`512e273`](https://github.com/belgattitude/flowblade/commit/512e273a11a0608438fdc29a85bc0578f9e37656) Thanks [@belgattitude](https://github.com/belgattitude)! - Minimum version of logtape to include upstream security fixes
- Updated dependencies [[`512e273`](https://github.com/belgattitude/flowblade/commit/512e273a11a0608438fdc29a85bc0578f9e37656), [`512e273`](https://github.com/belgattitude/flowblade/commit/512e273a11a0608438fdc29a85bc0578f9e37656)]:
  - @flowblade/core@0.3.2
  - @flowblade/sql-tag@0.3.6

## 0.28.1

### Patch Changes

- [#1353](https://github.com/belgattitude/flowblade/pull/1353) [`3f74e46`](https://github.com/belgattitude/flowblade/commit/3f74e46d5006a191ca5c9cf7209136cc8d8b086f) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild using newly pnpm setup
- Updated dependencies [[`3f74e46`](https://github.com/belgattitude/flowblade/commit/3f74e46d5006a191ca5c9cf7209136cc8d8b086f)]:
  - @flowblade/core@0.3.1

## 0.28.0

### Minor Changes

- [#1348](https://github.com/belgattitude/flowblade/pull/1348) [`6740eb1`](https://github.com/belgattitude/flowblade/commit/6740eb102f70af458229237f300fc753058c6c84) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to latest

### Patch Changes

- Updated dependencies [[`6740eb1`](https://github.com/belgattitude/flowblade/commit/6740eb102f70af458229237f300fc753058c6c84)]:
  - @flowblade/core@0.3.0

## 0.27.1

### Patch Changes

- [#1346](https://github.com/belgattitude/flowblade/pull/1346) [`0508230`](https://github.com/belgattitude/flowblade/commit/050823071af28214b351f393d3f270bacc9acf1c) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with latest tsdown, modernize monorepo

- Updated dependencies [[`0508230`](https://github.com/belgattitude/flowblade/commit/050823071af28214b351f393d3f270bacc9acf1c)]:
  - @flowblade/sql-tag@0.3.5
  - @flowblade/core@0.2.30

## 0.27.0

### Minor Changes

- [`1014b7b`](https://github.com/belgattitude/flowblade/commit/1014b7bb01fe6db48d1d675d3f7b10cec6fcc531) Thanks [@belgattitude](https://github.com/belgattitude)! - Update logtape minimum version to 2.3.0

## 0.26.0

### Minor Changes

- [#1293](https://github.com/belgattitude/flowblade/pull/1293) [`7e3e040`](https://github.com/belgattitude/flowblade/commit/7e3e0406d42e762c0dd9ffd93a263271d16bed79) Thanks [@belgattitude](https://github.com/belgattitude)! - Minimum duckdb version from 1.5.4-r.1 to 1.5.5-r.2

### Patch Changes

- [#1293](https://github.com/belgattitude/flowblade/pull/1293) [`7e3e040`](https://github.com/belgattitude/flowblade/commit/7e3e0406d42e762c0dd9ffd93a263271d16bed79) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to logtape to 2.2.4

## 0.25.1

### Patch Changes

- [#1271](https://github.com/belgattitude/flowblade/pull/1271) [`b51dafb`](https://github.com/belgattitude/flowblade/commit/b51dafbf953f233b58929bbd96c91807b4916b63) Thanks [@belgattitude](https://github.com/belgattitude)! - Minimum logtape is now 2.2.2 in peer-deps

  ```
  @logtape/logtape                   ^2.2.1  →  ^2.2.2
  ```

## 0.25.0

### Minor Changes

- [#1244](https://github.com/belgattitude/flowblade/pull/1244) [`62b0d71`](https://github.com/belgattitude/flowblade/commit/62b0d71f02fa7290f94c2b55421b1842f722ce5d) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to logtape 2.2.0

## 0.24.0

### Minor Changes

- [#1234](https://github.com/belgattitude/flowblade/pull/1234) [`cef0302`](https://github.com/belgattitude/flowblade/commit/cef0302fe1fc22a14ffde17b1ece579c6d697ddf) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb 1.5.4-r.1

### Patch Changes

- [#1234](https://github.com/belgattitude/flowblade/pull/1234) [`cef0302`](https://github.com/belgattitude/flowblade/commit/cef0302fe1fc22a14ffde17b1ece579c6d697ddf) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to latest logtape 2.1.5

## 0.23.1

### Patch Changes

- [#1221](https://github.com/belgattitude/flowblade/pull/1221) [`b6685b5`](https://github.com/belgattitude/flowblade/commit/b6685b533cb0e28486be13a036ae11ba50c339da) Thanks [@belgattitude](https://github.com/belgattitude)! - To latest logtape

## 0.23.0

### Minor Changes

- [#1208](https://github.com/belgattitude/flowblade/pull/1208) [`a570203`](https://github.com/belgattitude/flowblade/commit/a5702034c9372e7c1f59b60416c9a0bc14affd44) Thanks [@belgattitude](https://github.com/belgattitude)! - Query now accepts { text: string, values: unknown []} as alternative to SqlTag

## 0.22.0

### Minor Changes

- [#1196](https://github.com/belgattitude/flowblade/pull/1196) [`cdab5d5`](https://github.com/belgattitude/flowblade/commit/cdab5d5b07a3360d408fd297f390ac042a0ea25b) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb ^1.5.3-r.2

## 0.21.0

### Minor Changes

- [#1187](https://github.com/belgattitude/flowblade/pull/1187) [`d03faf3`](https://github.com/belgattitude/flowblade/commit/d03faf30620d94701ebb61657eb8ac2c80745cb7) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb 1.5.3

## 0.20.9

### Patch Changes

- [#1176](https://github.com/belgattitude/flowblade/pull/1176) [`58a6254`](https://github.com/belgattitude/flowblade/commit/58a6254d959974f590f4fd0cc23e285669febb7e) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb neo 1.5.2-r.2

## 0.20.8

### Patch Changes

- [#1165](https://github.com/belgattitude/flowblade/pull/1165) [`a07f4bf`](https://github.com/belgattitude/flowblade/commit/a07f4bfcf022c17990fe401fbb021a4bd9b62874) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to v2.1.0

## 0.20.7

### Patch Changes

- [#1132](https://github.com/belgattitude/flowblade/pull/1132) [`8900220`](https://github.com/belgattitude/flowblade/commit/8900220af07074476d8bad7534eee2cb3918872d) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild using tsdown 0.22

- Updated dependencies [[`8900220`](https://github.com/belgattitude/flowblade/commit/8900220af07074476d8bad7534eee2cb3918872d)]:
  - @flowblade/sql-tag@0.3.4
  - @flowblade/core@0.2.29

## 0.20.6

### Patch Changes

- [#1121](https://github.com/belgattitude/flowblade/pull/1121) [`875dd44`](https://github.com/belgattitude/flowblade/commit/875dd44d61913a6e6c937327c2814e0f1de09ad4) Thanks [@belgattitude](https://github.com/belgattitude)! - logtape to ^2.0.7

## 0.20.5

### Patch Changes

- [#1057](https://github.com/belgattitude/flowblade/pull/1057) [`288c156`](https://github.com/belgattitude/flowblade/commit/288c15627d965196984ae26623cf39b4c2e18742) Thanks [@belgattitude](https://github.com/belgattitude)! - Correctly expose the query error message in the logger

## 0.20.4

### Patch Changes

- [#1054](https://github.com/belgattitude/flowblade/pull/1054) [`8ff8837`](https://github.com/belgattitude/flowblade/commit/8ff8837c2e344c2c413e5a33f227e0da7c3f5633) Thanks [@belgattitude](https://github.com/belgattitude)! - Refactor DatasourceStreamOptions into QueryStreamOptions with name support

- Updated dependencies [[`8ff8837`](https://github.com/belgattitude/flowblade/commit/8ff8837c2e344c2c413e5a33f227e0da7c3f5633)]:
  - @flowblade/core@0.2.28

## 0.20.3

### Patch Changes

- [#1052](https://github.com/belgattitude/flowblade/pull/1052) [`094de6f`](https://github.com/belgattitude/flowblade/commit/094de6fc7ad40821ed347e2424b7415ed75aab5b) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb 1.5.2

- [#1052](https://github.com/belgattitude/flowblade/pull/1052) [`094de6f`](https://github.com/belgattitude/flowblade/commit/094de6fc7ad40821ed347e2424b7415ed75aab5b) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild using latest tsdown

- Updated dependencies [[`094de6f`](https://github.com/belgattitude/flowblade/commit/094de6fc7ad40821ed347e2424b7415ed75aab5b)]:
  - @flowblade/sql-tag@0.3.3
  - @flowblade/core@0.2.27

## 0.20.2

### Patch Changes

- [#1051](https://github.com/belgattitude/flowblade/pull/1051) [`0c18879`](https://github.com/belgattitude/flowblade/commit/0c188792bda5676b2e4a2a267fe3418ad5f7dcc4) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb node-api 1.5.1-r.2

## 0.20.1

### Patch Changes

- [#1028](https://github.com/belgattitude/flowblade/pull/1028) [`f5b5f2a`](https://github.com/belgattitude/flowblade/commit/f5b5f2a4a8070e6cf76ee8aa97af32308ad6f1e6) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb node from 1.5.0-r.1 to 1.5.1-r.1

## 0.20.0

### Minor Changes

- [#1021](https://github.com/belgattitude/flowblade/pull/1021) [`a3829ed`](https://github.com/belgattitude/flowblade/commit/a3829ed309881a4d501db2241a0bd7e74eb63790) Thanks [@belgattitude](https://github.com/belgattitude)! - Add support for @logtape/logtape

  Both source-duckdb and source-kysely now support [@logtape/logtape](https://github.com/dahlia/logtape) for logging. This allows users to easily integrate logging into their applications when using these sources.

  Read the documentation on their [official website](https://logtape.org/).

  ## Example

  ### Nextjs

  Add the file `src/server/config/logtape-server.config.ts` with the following content:

  ```typescript
  import { flowbladeLogtapeDuckdbConfig } from "@flowblade/source-duckdb";
  import { type Config, getConsoleSink } from "@logtape/logtape";
  import { getOpenTelemetrySink } from "@logtape/otel";
  import { getPrettyFormatter } from "@logtape/pretty";
  import { resourceFromAttributes } from "@opentelemetry/resources";
  import { ATTR_TELEMETRY_SDK_LANGUAGE } from "@opentelemetry/semantic-conventions";

  import { serverEnv } from "../../env/server.env.mjs";

  const otelEndpoint = serverEnv.OTEL_EXPORTER_OTLP_ENDPOINT;
  const isOtelEnabled = otelEndpoint !== undefined && otelEndpoint.length > 0;

  const otelSink = isOtelEnabled
    ? getOpenTelemetrySink({
        serviceName: "service_name",
        otlpExporterConfig: {
          url: serverEnv.OTEL_EXPORTER_OTLP_ENDPOINT,
          keepAlive: true,
          // headers: { 'x-api-key': 'my-api-key' },
        },
        diagnostics: true,
        objectRenderer: "json",
        additionalResource: resourceFromAttributes({
          [ATTR_TELEMETRY_SDK_LANGUAGE]: "javascript",
        }),
      })
    : undefined;

  const withLoggerOtelSink = (sinks: string[]) => {
    if (isOtelEnabled) {
      return [...sinks, "otel"];
    }
    return sinks;
  };

  export const logtapeServerConfig = {
    sinks: {
      console: getConsoleSink({
        nonBlocking: {
          bufferSize: 1, // Flush after n records
          flushInterval: 30, // Flush every n ms
        },
        formatter: getPrettyFormatter({
          properties: true,
        }),
      }),
      ...(isOtelEnabled ? { otel: otelSink } : {}),
    },
    loggers: [
      // Log errors that can happen if the logger isn't working
      {
        category: ["logtape", "meta"],
        lowestLevel: "error",
        sinks: ["console"],
      },
      {
        category: ["logtape", "meta", "otel"],
        lowestLevel: "error",
        sinks: ["console"],
      },
      // General logger for the app
      {
        category: "app",
        lowestLevel: "info",
        sinks: withLoggerOtelSink(["console"]),
      },
      // Logger for duckdb
      {
        category: flowbladeLogtapeDuckdbConfig.categories,
        lowestLevel: "info",
        sinks: withLoggerOtelSink(["console"]),
      },
    ],
  } as const satisfies Config<string, string>;
  ```

  Initialize your `src/intrumentation.ts` file with:

  ```typescript
  import { configure } from "@logtape/logtape";

  import { logtapeServerConfig } from "@/server/config/logtape-server.config.ts";

  export async function register() {
    if (process.env.NEXT_RUNTIME === "nodejs") {
      await configure(logtapeServerConfig);
    }
  }
  ```

## 0.19.0

### Minor Changes

- [#1018](https://github.com/belgattitude/flowblade/pull/1018) [`5889baa`](https://github.com/belgattitude/flowblade/commit/5889baa123a53dfd2a917ab4d70040726c32418b) Thanks [@belgattitude](https://github.com/belgattitude)! - Updated to duckdb 1.5.0

### Patch Changes

- [#1018](https://github.com/belgattitude/flowblade/pull/1018) [`5889baa`](https://github.com/belgattitude/flowblade/commit/5889baa123a53dfd2a917ab4d70040726c32418b) Thanks [@belgattitude](https://github.com/belgattitude)! - Build with latest tsdown 0.21.1

- Updated dependencies [[`5889baa`](https://github.com/belgattitude/flowblade/commit/5889baa123a53dfd2a917ab4d70040726c32418b)]:
  - @flowblade/sql-tag@0.3.2
  - @flowblade/core@0.2.26

## 0.18.0

### Minor Changes

- [#1010](https://github.com/belgattitude/flowblade/pull/1010) [`1417a54`](https://github.com/belgattitude/flowblade/commit/1417a545be43f704656906c884d748080704a2cb) Thanks [@belgattitude](https://github.com/belgattitude)! - Upgrade to duckdb 1.4.4-r.1

## 0.17.3

### Patch Changes

- Updated dependencies [[`1067e72`](https://github.com/belgattitude/flowblade/commit/1067e72ea26c4cc1e4268a160fbaee72fbb4b8b4)]:
  - @flowblade/sql-tag@0.3.0
  - @flowblade/core@0.2.25

## 0.17.2

### Patch Changes

- [#984](https://github.com/belgattitude/flowblade/pull/984) [`f56bc3d`](https://github.com/belgattitude/flowblade/commit/f56bc3df11dbdee2b98aea1afc81e3fb16a04c15) Thanks [@belgattitude](https://github.com/belgattitude)! - Update duckdb neo to 1.4.3-r.3

## 0.17.1

### Patch Changes

- [#971](https://github.com/belgattitude/flowblade/pull/971) [`fba8cf0`](https://github.com/belgattitude/flowblade/commit/fba8cf0d13ffb1225cad6895a39447d5255befc7) Thanks [@belgattitude](https://github.com/belgattitude)! - Add convenience method queryOrThrow

- Updated dependencies [[`fba8cf0`](https://github.com/belgattitude/flowblade/commit/fba8cf0d13ffb1225cad6895a39447d5255befc7)]:
  - @flowblade/core@0.2.25

## 0.17.0

### Minor Changes

- [#970](https://github.com/belgattitude/flowblade/pull/970) [`33641ee`](https://github.com/belgattitude/flowblade/commit/33641eea6b411d8e0b5650f4c3ddb28f3017a39a) Thanks [@belgattitude](https://github.com/belgattitude)! - Expose QResult class and QError type

### Patch Changes

- [#967](https://github.com/belgattitude/flowblade/pull/967) [`d9403ae`](https://github.com/belgattitude/flowblade/commit/d9403ae24963728d7ecd8afe25e320c9a6eed074) Thanks [@belgattitude](https://github.com/belgattitude)! - Moved @flowblade/core and @flowblade/sql-tag to regular deps instead of peer deps

## 0.16.3

### Patch Changes

- [`ffc7285`](https://github.com/belgattitude/flowblade/commit/ffc7285ba0addad8b1776d47e101fe42c1742d57) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb/node-api 1.4.3-r.2

- Updated dependencies [[`ffc7285`](https://github.com/belgattitude/flowblade/commit/ffc7285ba0addad8b1776d47e101fe42c1742d57)]:
  - @flowblade/sql-tag@0.2.0
  - @flowblade/core@0.2.24

## 0.16.2

### Patch Changes

- [#964](https://github.com/belgattitude/flowblade/pull/964) [`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8) Thanks [@belgattitude](https://github.com/belgattitude)! - Replace tsup by tsdown to build packages

- [#964](https://github.com/belgattitude/flowblade/pull/964) [`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8) Thanks [@belgattitude](https://github.com/belgattitude)! - Add bun support tests (unit & e2e)

- Updated dependencies [[`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8), [`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8)]:
  - @flowblade/sql-tag@0.1.18
  - @flowblade/core@0.2.24

## 0.16.1

### Patch Changes

- [#957](https://github.com/belgattitude/flowblade/pull/957) [`1d5aa8e`](https://github.com/belgattitude/flowblade/commit/1d5aa8e3514c78ab8018089001f33eabcece9fda) Thanks [@belgattitude](https://github.com/belgattitude)! - Use Date.now() rather than performance.now() for internal spans

- Updated dependencies [[`1d5aa8e`](https://github.com/belgattitude/flowblade/commit/1d5aa8e3514c78ab8018089001f33eabcece9fda), [`1d5aa8e`](https://github.com/belgattitude/flowblade/commit/1d5aa8e3514c78ab8018089001f33eabcece9fda), [`1d5aa8e`](https://github.com/belgattitude/flowblade/commit/1d5aa8e3514c78ab8018089001f33eabcece9fda), [`1d5aa8e`](https://github.com/belgattitude/flowblade/commit/1d5aa8e3514c78ab8018089001f33eabcece9fda), [`1d5aa8e`](https://github.com/belgattitude/flowblade/commit/1d5aa8e3514c78ab8018089001f33eabcece9fda)]:
  - @flowblade/core@0.2.23

## 0.16.0

### Minor Changes

- [#934](https://github.com/belgattitude/flowblade/pull/934) [`ac08167`](https://github.com/belgattitude/flowblade/commit/ac08167d05c908df77c16474979e3753f6e699ad) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb/node-api 1.4.3-r1

  See [duckdb/node-api release notes](https://duckdb.org/2025/12/09/announcing-duckdb-143) for details:

## 0.15.3

### Patch Changes

- [#922](https://github.com/belgattitude/flowblade/pull/922) [`3e2633f`](https://github.com/belgattitude/flowblade/commit/3e2633fd49b53af2b0a5c446b741d61dbc7a224b) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with esbuild 0.27.1

- Updated dependencies [[`3e2633f`](https://github.com/belgattitude/flowblade/commit/3e2633fd49b53af2b0a5c446b741d61dbc7a224b), [`15bdbd4`](https://github.com/belgattitude/flowblade/commit/15bdbd42bd8d904b13e8eb7629139a409cf56026)]:
  - @flowblade/sql-tag@0.1.17
  - @flowblade/core@0.2.21

## 0.15.2

### Patch Changes

- [`d878ad8`](https://github.com/belgattitude/flowblade/commit/d878ad8579dae8ff202377df99693b139e5c2fee) Thanks [@belgattitude](https://github.com/belgattitude)! - Use latest typescript-result

  Re-release https://github.com/belgattitude/flowblade/pull/915

- Updated dependencies [[`d878ad8`](https://github.com/belgattitude/flowblade/commit/d878ad8579dae8ff202377df99693b139e5c2fee)]:
  - @flowblade/core@0.2.20

## 0.15.1

### Patch Changes

- [#915](https://github.com/belgattitude/flowblade/pull/915) [`22f1611`](https://github.com/belgattitude/flowblade/commit/22f1611702d8cd8cba2549cfb1d41e8ebaafbedf) Thanks [@belgattitude](https://github.com/belgattitude)! - Support for latest typescript-result

- Updated dependencies [[`22f1611`](https://github.com/belgattitude/flowblade/commit/22f1611702d8cd8cba2549cfb1d41e8ebaafbedf)]:
  - @flowblade/core@0.2.19

## 0.15.0

### Minor Changes

- [#885](https://github.com/belgattitude/flowblade/pull/885) [`5211a4d`](https://github.com/belgattitude/flowblade/commit/5211a4d2c52fdb638ba203c8fb7c67b8c503d635) Thanks [@belgattitude](https://github.com/belgattitude)! - Update @duckdb/node-api 1.4.1-r.5 to 1.4.2-r.1

## 0.14.3

### Patch Changes

- [#879](https://github.com/belgattitude/flowblade/pull/879) [`e8219e7`](https://github.com/belgattitude/flowblade/commit/e8219e72e5cf54f77ad15d784c655f36fd79e35e) Thanks [@belgattitude](https://github.com/belgattitude)! - Update @duckdb/node-api dep from 1.4.1-r.4 to 1.4.1-r.5

## 0.14.2

### Patch Changes

- [#870](https://github.com/belgattitude/flowblade/pull/870) [`3cff1d0`](https://github.com/belgattitude/flowblade/commit/3cff1d0c37fde777341a12b596c4ccafb05bae4e) Thanks [@belgattitude](https://github.com/belgattitude)! - No code change, republish from CI

- Updated dependencies [[`3cff1d0`](https://github.com/belgattitude/flowblade/commit/3cff1d0c37fde777341a12b596c4ccafb05bae4e)]:
  - @flowblade/core@0.2.18
  - @flowblade/sql-tag@0.1.16

## 0.14.1

### Patch Changes

- [#829](https://github.com/belgattitude/flowblade/pull/829) [`5f0fbb9`](https://github.com/belgattitude/flowblade/commit/5f0fbb9cf43b811f20fe67d7403ccde8f3984413) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb neo 1.4.1-r.1

## 0.14.0

### Minor Changes

- [#823](https://github.com/belgattitude/flowblade/pull/823) [`2da2d9d`](https://github.com/belgattitude/flowblade/commit/2da2d9deaaf1d541fd987919ab1258e7ef3bd2b4) Thanks [@belgattitude](https://github.com/belgattitude)! - Minimum version for duckdb to ^1.4.0-r.2

## 0.13.0

### Minor Changes

- [#805](https://github.com/belgattitude/flowblade/pull/805) [`785536b`](https://github.com/belgattitude/flowblade/commit/785536b468160bfa251fcb6ad28d0604852c1c34) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb 1.4.0-r.1

## 0.12.1

### Patch Changes

- [`ca4ce8e`](https://github.com/belgattitude/flowblade/commit/ca4ce8ea3d71dbf05cdec18204cccea5d4418e06) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to kysely ^0.28.7

## 0.12.0

### Minor Changes

- [#778](https://github.com/belgattitude/flowblade/pull/778) [`45645a7`](https://github.com/belgattitude/flowblade/commit/45645a750aedb3f7e4eb691b0932020bf767e15c) Thanks [@belgattitude](https://github.com/belgattitude)! - **[security]** Revert upgrade to duckdb 1.3.3 !

  See https://github.com/duckdb/duckdb-node/security/advisories/GHSA-w62p-hx95-gf2c

## 0.11.0

### Minor Changes

- [#776](https://github.com/belgattitude/flowblade/pull/776) [`b3d794f`](https://github.com/belgattitude/flowblade/commit/b3d794ffc1eaa6915f626163eb70b591a0cb4244) Thanks [@belgattitude](https://github.com/belgattitude)! - Update duckdb neo to 1.3.3

## 0.10.4

### Patch Changes

- [#755](https://github.com/belgattitude/flowblade/pull/755) [`e7de984`](https://github.com/belgattitude/flowblade/commit/e7de984a830b8959653f5faabad3458ba4fd0b19) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to @httpx/dsn-parser to ^1.9.3 to fix an upstream issue

  See: https://github.com/belgattitude/httpx/releases/tag/%40httpx%2Fdsn-parser%401.9.3

## 0.10.3

### Patch Changes

- [#730](https://github.com/belgattitude/flowblade/pull/730) [`281099e`](https://github.com/belgattitude/flowblade/commit/281099ee96e19f8d146434c1d6234f8fa1108ee1) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb next 1.3.2-alpha.26

## 0.10.2

### Patch Changes

- [#685](https://github.com/belgattitude/flowblade/pull/685) [`4e9c0df`](https://github.com/belgattitude/flowblade/commit/4e9c0dfedd695d6a27df99f17318029bf298a7cb) Thanks [@belgattitude](https://github.com/belgattitude)! - Updated duckdb/node-api to 1.3.2-alpha.25

- Updated dependencies [[`4e9c0df`](https://github.com/belgattitude/flowblade/commit/4e9c0dfedd695d6a27df99f17318029bf298a7cb)]:
  - @flowblade/core@0.2.16

## 0.10.1

### Patch Changes

- [#683](https://github.com/belgattitude/flowblade/pull/683) [`5f4b2a9`](https://github.com/belgattitude/flowblade/commit/5f4b2a9cda5521bd03d569d0cf6af7c015baa92e) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to latest duckdb 1.3.2-alpha.24

- Updated dependencies [[`5f4b2a9`](https://github.com/belgattitude/flowblade/commit/5f4b2a9cda5521bd03d569d0cf6af7c015baa92e)]:
  - @flowblade/core@0.2.15

## 0.10.0

### Minor Changes

- [#680](https://github.com/belgattitude/flowblade/pull/680) [`3b9bda0`](https://github.com/belgattitude/flowblade/commit/3b9bda0de1ab42cf596bf0076dd6d8bab1b71ecf) Thanks [@belgattitude](https://github.com/belgattitude)! - Updated to latest @duckdb/node-api@1.3.1-alpha.23

## 0.9.1

### Patch Changes

- [#678](https://github.com/belgattitude/flowblade/pull/678) [`8a77da6`](https://github.com/belgattitude/flowblade/commit/8a77da6a2e12880e5655c3efdd7185822c99589a) Thanks [@belgattitude](https://github.com/belgattitude)! - Drop node 18.x, requires node 20.9.0 or higher and add node 24.x to the CI.

- Updated dependencies [[`8a77da6`](https://github.com/belgattitude/flowblade/commit/8a77da6a2e12880e5655c3efdd7185822c99589a)]:
  - @flowblade/sql-tag@0.1.15
  - @flowblade/core@0.2.14

## 0.9.0

### Minor Changes

- [#672](https://github.com/belgattitude/flowblade/pull/672) [`af81296`](https://github.com/belgattitude/flowblade/commit/af8129668bde983bce0e6bbea9d6d438461ad9ea) Thanks [@belgattitude](https://github.com/belgattitude)! - Updated to duckdb 1.3.1-alpha.22

## 0.8.5

### Patch Changes

- [#669](https://github.com/belgattitude/flowblade/pull/669) [`d1daef2`](https://github.com/belgattitude/flowblade/commit/d1daef252b3761d6ad39ea4cc5e4313e2e73e393) Thanks [@belgattitude](https://github.com/belgattitude)! - Export missing QResultJsonifiable type

- Updated dependencies [[`d1daef2`](https://github.com/belgattitude/flowblade/commit/d1daef252b3761d6ad39ea4cc5e4313e2e73e393)]:
  - @flowblade/core@0.2.13

## 0.8.4

### Patch Changes

- [#667](https://github.com/belgattitude/flowblade/pull/667) [`d568d76`](https://github.com/belgattitude/flowblade/commit/d568d76e104ad656c96638228089a036aaf9b7a8) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix QResult.map inference

- Updated dependencies [[`d568d76`](https://github.com/belgattitude/flowblade/commit/d568d76e104ad656c96638228089a036aaf9b7a8)]:
  - @flowblade/core@0.2.12

## 0.8.3

### Patch Changes

- Updated dependencies [[`a0b28d6`](https://github.com/belgattitude/flowblade/commit/a0b28d6091190cb81527f549df8e10f8a7e89b08)]:
  - @flowblade/sql-tag@0.1.14
  - @flowblade/core@0.2.11

## 0.8.2

### Patch Changes

- Updated dependencies [[`a30f5e3`](https://github.com/belgattitude/flowblade/commit/a30f5e3ce23d18e9a9291b9cf3dd319dd3e40786)]:
  - @flowblade/sql-tag@0.1.13
  - @flowblade/core@0.2.11

## 0.8.1

### Patch Changes

- [#658](https://github.com/belgattitude/flowblade/pull/658) [`fb12c6e`](https://github.com/belgattitude/flowblade/commit/fb12c6ef77f87df6aea105018ecd19d1e77e52fc) Thanks [@belgattitude](https://github.com/belgattitude)! - Doc fixes

- Updated dependencies [[`fb12c6e`](https://github.com/belgattitude/flowblade/commit/fb12c6ef77f87df6aea105018ecd19d1e77e52fc)]:
  - @flowblade/core@0.2.11

## 0.8.0

### Minor Changes

- [#656](https://github.com/belgattitude/flowblade/pull/656) [`111838e`](https://github.com/belgattitude/flowblade/commit/111838e20b6e92df149398097ceab2e7e1054ed7) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to `@duckdb/node-api@1.3.0-alpha.21`

## 0.7.2

### Patch Changes

- [#652](https://github.com/belgattitude/flowblade/pull/652) [`092d4a0`](https://github.com/belgattitude/flowblade/commit/092d4a055202723520ad49c507b2b66fac7739e3) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with tsup 8.5.0

- Updated dependencies [[`092d4a0`](https://github.com/belgattitude/flowblade/commit/092d4a055202723520ad49c507b2b66fac7739e3)]:
  - @flowblade/sql-tag@0.1.12
  - @flowblade/core@0.2.10

## 0.7.1

### Patch Changes

- [#643](https://github.com/belgattitude/flowblade/pull/643) [`8733fad`](https://github.com/belgattitude/flowblade/commit/8733fada4a93582e499f5533755a033af2bc49f7) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with latest esbuild 0.25.4

- Updated dependencies [[`8733fad`](https://github.com/belgattitude/flowblade/commit/8733fada4a93582e499f5533755a033af2bc49f7)]:
  - @flowblade/sql-tag@0.1.11
  - @flowblade/core@0.2.9

## 0.7.0

### Minor Changes

- [#558](https://github.com/belgattitude/flowblade/pull/558) [`c96909f`](https://github.com/belgattitude/flowblade/commit/c96909fd6a0d02045e6f9aa459064a216f640486) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb 1.2.2

## 0.6.0

### Minor Changes

- [#532](https://github.com/belgattitude/flowblade/pull/532) [`bda3fc2`](https://github.com/belgattitude/flowblade/commit/bda3fc21d5d7d181fbc6354281330d74fe1de09d) Thanks [@belgattitude](https://github.com/belgattitude)! - Update duckdb-neo to @duckdb/node-api@^1.0.0-alpha.17

## 0.5.0

### Minor Changes

- [#474](https://github.com/belgattitude/flowblade/pull/474) [`3442dc3`](https://github.com/belgattitude/flowblade/commit/3442dc3f3e2f3a3fdd6edb4e8d9d3edbd486bddf) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to @duckdb/node-api 1.2.1

## 0.4.0

### Minor Changes

- [#443](https://github.com/belgattitude/flowblade/pull/443) [`cf4add9`](https://github.com/belgattitude/flowblade/commit/cf4add9421ab8582d62088c7218d8fc75b72ef12) Thanks [@belgattitude](https://github.com/belgattitude)! - Updated to duckdb neo 1.2.0-alpha.15

## 0.3.2

### Patch Changes

- Updated dependencies [[`9b02388`](https://github.com/belgattitude/flowblade/commit/9b023886645a2f8ba86f1b90f21eaae46c54fb15)]:
  - @flowblade/sql-tag@0.1.10
  - @flowblade/core@0.2.8

## 0.3.1

### Patch Changes

- [#386](https://github.com/belgattitude/flowblade/pull/386) [`eed7d6e`](https://github.com/belgattitude/flowblade/commit/eed7d6ee345634914aefbee5b53026b5f05d18e4) Thanks [@belgattitude](https://github.com/belgattitude)! - Disallow duckdb neo < 2

## 0.3.0

### Minor Changes

- [#379](https://github.com/belgattitude/flowblade/pull/379) [`364a908`](https://github.com/belgattitude/flowblade/commit/364a908b6c72dd272e8196813809c02734d06261) Thanks [@belgattitude](https://github.com/belgattitude)! - Bump minimum duckdb neo version to 1.2.0-alpha.14

## 0.2.1

### Patch Changes

- [#366](https://github.com/belgattitude/flowblade/pull/366) [`170627e`](https://github.com/belgattitude/flowblade/commit/170627e2ea7f5f94baa361c6c233e74b7fbd9107) Thanks [@belgattitude](https://github.com/belgattitude)! - Minimum duckdb version is ^1.1.3-alpha.13

## 0.2.0

### Minor Changes

- [#357](https://github.com/belgattitude/flowblade/pull/357) [`3ef93a8`](https://github.com/belgattitude/flowblade/commit/3ef93a8c4db16f1eabd3c0898b590c9980e71664) Thanks [@belgattitude](https://github.com/belgattitude)! - Expose { sql } from @flowblade/sql-tag

## 0.1.13

### Patch Changes

- [#352](https://github.com/belgattitude/flowblade/pull/352) [`a0b6225`](https://github.com/belgattitude/flowblade/commit/a0b622574ca46396481dd5fd8af407e45e5f1710) Thanks [@belgattitude](https://github.com/belgattitude)! - Update duckdb-neo to latest alpha to fix issues with nextjs in standalone mode.

  You must update duckdb/node-api to latest 1.1.3-alpha.12, see https://github.com/duckdb/duckdb-node-neo/pull/127

## 0.1.12

### Patch Changes

- [#337](https://github.com/belgattitude/flowblade/pull/337) [`a4c0261`](https://github.com/belgattitude/flowblade/commit/a4c02616b082b244fc095ff97086a40f15545019) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to latest duckdb-neo alpha

- [#337](https://github.com/belgattitude/flowblade/pull/337) [`a4c0261`](https://github.com/belgattitude/flowblade/commit/a4c02616b082b244fc095ff97086a40f15545019) Thanks [@belgattitude](https://github.com/belgattitude)! - Update browserslist baseline

- Updated dependencies [[`a4c0261`](https://github.com/belgattitude/flowblade/commit/a4c02616b082b244fc095ff97086a40f15545019)]:
  - @flowblade/sql-tag@0.1.9
  - @flowblade/core@0.2.8

## 0.1.11

### Patch Changes

- [#328](https://github.com/belgattitude/flowblade/pull/328) [`485d95e`](https://github.com/belgattitude/flowblade/commit/485d95ee70b6af2a9ce32ee42420cd1cf8fbdd19) Thanks [@belgattitude](https://github.com/belgattitude)! - Update browserslist minimums

  ```
  defaults
  chrome >= 96
  firefox >= 94
  edge >= 91
  safari >= 15
  ios >= 15
  opera >= 83
  ```

- Updated dependencies [[`485d95e`](https://github.com/belgattitude/flowblade/commit/485d95ee70b6af2a9ce32ee42420cd1cf8fbdd19)]:
  - @flowblade/sql-tag@0.1.8
  - @flowblade/core@0.2.7

## 0.1.10

### Patch Changes

- Updated dependencies [[`1a5cf14`](https://github.com/belgattitude/flowblade/commit/1a5cf14e3db80e086301cf588c5c49a3076ec8af), [`1a5cf14`](https://github.com/belgattitude/flowblade/commit/1a5cf14e3db80e086301cf588c5c49a3076ec8af)]:
  - @flowblade/core@0.2.6

## 0.1.9

### Patch Changes

- [#307](https://github.com/belgattitude/flowblade/pull/307) [`ff2d08e`](https://github.com/belgattitude/flowblade/commit/ff2d08e651bfc741e51929b3f7f5cbb99a134a41) Thanks [@belgattitude](https://github.com/belgattitude)! - Breaking: replace duckdb-async driver by @duckdb/node-api alpha

## 0.1.8

### Patch Changes

- Updated dependencies [[`067a968`](https://github.com/belgattitude/flowblade/commit/067a968759302e5e5a70c45363754a77b1301f24)]:
  - @flowblade/sql-tag@0.1.7

## 0.1.7

### Patch Changes

- Updated dependencies [[`2c61d77`](https://github.com/belgattitude/flowblade/commit/2c61d77025259157fe2e4e4917f52682dcd578aa), [`0bcf17a`](https://github.com/belgattitude/flowblade/commit/0bcf17a9eff68ad6b6eebbbb6a36354ed3f5abe4)]:
  - @flowblade/sql-tag@0.1.6
  - @flowblade/core@0.2.5

## 0.1.6

### Patch Changes

- Updated dependencies [[`4099ebb`](https://github.com/belgattitude/flowblade/commit/4099ebb434deaa1094c27cda0247b35e2d5ee325)]:
  - @flowblade/sql-tag@0.1.5

## 0.1.5

### Patch Changes

- Updated dependencies [[`93f3cb0`](https://github.com/belgattitude/flowblade/commit/93f3cb07c44a37ce608720bd7dd28200a1e2d790)]:
  - @flowblade/core@0.2.4

## 0.1.4

### Patch Changes

- [#270](https://github.com/belgattitude/flowblade/pull/270) [`389491e`](https://github.com/belgattitude/flowblade/commit/389491e37a918d441ac574aac3ebb0700ba02d79) Thanks [@belgattitude](https://github.com/belgattitude)! - Patch version but a lot of BC for datasource components

- Updated dependencies [[`389491e`](https://github.com/belgattitude/flowblade/commit/389491e37a918d441ac574aac3ebb0700ba02d79)]:
  - @flowblade/sql-tag@0.1.4
  - @flowblade/core@0.2.3

## 0.1.3

### Patch Changes

- Updated dependencies [[`493e1e8`](https://github.com/belgattitude/flowblade/commit/493e1e808b8435b7dbfa8ebc2a37d95d91710925)]:
  - @flowblade/sql-tag@0.1.3

## 0.1.2

### Patch Changes

- [#250](https://github.com/belgattitude/flowblade/pull/250) [`bbacdbf`](https://github.com/belgattitude/flowblade/commit/bbacdbff458c079df721db6241c3ff042c1c0e16) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix last release

- Updated dependencies [[`bbacdbf`](https://github.com/belgattitude/flowblade/commit/bbacdbff458c079df721db6241c3ff042c1c0e16)]:
  - @flowblade/core@0.2.2
  - @flowblade/sql-tag@0.1.2

## 0.1.1

### Patch Changes

- [#244](https://github.com/belgattitude/flowblade/pull/244) [`1f9ad6c`](https://github.com/belgattitude/flowblade/commit/1f9ad6cb5ba87a4299066a41af383e74865c6a3b) Thanks [@belgattitude](https://github.com/belgattitude)! - Initial alpha version for source duckdb

- [`546c69f`](https://github.com/belgattitude/flowblade/commit/546c69f7d52aa28ca0386b8076abc4ddd531afbb) - Republish

- Updated dependencies [[`1f9ad6c`](https://github.com/belgattitude/flowblade/commit/1f9ad6cb5ba87a4299066a41af383e74865c6a3b), [`546c69f`](https://github.com/belgattitude/flowblade/commit/546c69f7d52aa28ca0386b8076abc4ddd531afbb)]:
  - @flowblade/core@0.2.1
  - @flowblade/sql-tag@0.1.1

## 1.0.0

### Minor Changes

- [#237](https://github.com/belgattitude/flowblade/pull/237) [`7aaa524`](https://github.com/belgattitude/flowblade/commit/7aaa524be9981fbdcf153a3ae196754cde05c663) Thanks [@belgattitude](https://github.com/belgattitude)! - Create @flowblade/core package

  **Warning**: This is a breaking change

  Create `@flowblade/core` package to centralize common types and utilities. If you're relying on `@flowblade/source-kysely` or `@flowblade/source-duckdb`, you'll need to update your imports for `QueryResults` and others.

  ```typescript
  import type { QueryResult } from "@flowblade/core";
  import type { KyselyDatasource } from "@flowblade/source-kysely";
  ```

  And ensure that @flowblade/core is installed:

  ```bash
  yarn add @flowblade/core @flowblade/source-kysely kysely
  ```

- [#237](https://github.com/belgattitude/flowblade/pull/237) [`e35801e`](https://github.com/belgattitude/flowblade/commit/e35801e0b7b36721dc70882c4da822a7a44b3836) Thanks [@belgattitude](https://github.com/belgattitude)! - Initial alpha release of @flowblade/source-duckdb

### Patch Changes

- Updated dependencies [[`d39d89c`](https://github.com/belgattitude/flowblade/commit/d39d89c88586fade87037081fa14d70e087b4017)]:
  - @flowblade/sql-tag@0.1.0

# @flowblade/source-knex

## 1.7.0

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

## 1.6.0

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

- [#1700](https://github.com/belgattitude/flowblade/pull/1700) [`06e273a`](https://github.com/belgattitude/flowblade/commit/06e273ac0579dd0a5b5f8ca8c4ca4ba71481e67e) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix writes that were kept or lost when a `tx.savepoint()` runs at the same time as the rest of its transaction
  
  - The transaction waits for the end of a savepoint that isn't awaited. Its commit could keep queries that the savepoint undid after.
  - With Kysely and Knex, the other queries and savepoints of the transaction now wait for the end of an open savepoint, as with Bun.sql. Undoing the savepoint also undid them, without an error.
  - With Kysely and Knex, a query of `tx` in the callback of a savepoint is now refused, and the transaction fails: use the datasource given to the callback.
- Updated dependencies [[`94c147f`](https://github.com/belgattitude/flowblade/commit/94c147f57c6258f9832d06820255f91203630559), [`ccf19b0`](https://github.com/belgattitude/flowblade/commit/ccf19b08e2c1d67023f84ad29eaaf1b4466711aa), [`aa5f653`](https://github.com/belgattitude/flowblade/commit/aa5f653e0059bae257e5bec96ff8f6bcc431c53a), [`ccf19b0`](https://github.com/belgattitude/flowblade/commit/ccf19b08e2c1d67023f84ad29eaaf1b4466711aa), [`06e273a`](https://github.com/belgattitude/flowblade/commit/06e273ac0579dd0a5b5f8ca8c4ca4ba71481e67e)]:
  - @flowblade/core@0.22.0

## 1.5.1

### Patch Changes

- [#1693](https://github.com/belgattitude/flowblade/pull/1693) [`a0e5bac`](https://github.com/belgattitude/flowblade/commit/a0e5bac5964d83f5612d0a59fd6aedb789f6f80b) Thanks [@belgattitude](https://github.com/belgattitude)! - `ds.features.streaming` is `true`: the adapter has `stream()`
- Updated dependencies [[`a0e5bac`](https://github.com/belgattitude/flowblade/commit/a0e5bac5964d83f5612d0a59fd6aedb789f6f80b)]:
  - @flowblade/core@0.21.0

## 1.5.0

### Minor Changes

- [#1690](https://github.com/belgattitude/flowblade/pull/1690) [`68a6c1c`](https://github.com/belgattitude/flowblade/commit/68a6c1cb7634c5e82b717c5f44b2a26332a8c214) Thanks [@belgattitude](https://github.com/belgattitude)! - feat(source-knex): the streams that are aborted, time out or are left early are cancelled on Postgres and MySQL
  
  - The query kept running until its end, with its connection of the pool. In a transaction, it still does.
  - A stream no longer waits forever when its connection is lost (Postgres, MySQL).
  - SQL Server: the rows no longer fill the memory when they are read slowly.
  - With an external pool (`connectionPool` option of Knex), a query that times out no longer sends its cancellation to the default server of the driver: its connection is replaced.
  - Knex 3.3 or newer is required, see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/source-knex/UPGRADE.md).

- [#1690](https://github.com/belgattitude/flowblade/pull/1690) [`68a6c1c`](https://github.com/belgattitude/flowblade/commit/68a6c1cb7634c5e82b717c5f44b2a26332a8c214) Thanks [@belgattitude](https://github.com/belgattitude)! - feat: `ds.features.streamCancellation` tells if the query of an aborted `stream()` can be stopped on the database
  
  Your own datasources must set it when they declare their `features`, see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md).

### Patch Changes

- Updated dependencies [[`68a6c1c`](https://github.com/belgattitude/flowblade/commit/68a6c1cb7634c5e82b717c5f44b2a26332a8c214)]:
  - @flowblade/core@0.20.0

## 1.4.1

### Patch Changes

- Updated dependencies [[`62f8846`](https://github.com/belgattitude/flowblade/commit/62f88464b364ac39d0dc09a3fdaf337a0325a2c5)]:
  - @flowblade/core@0.19.0

## 1.4.0

### Minor Changes

- [#1652](https://github.com/belgattitude/flowblade/pull/1652) [`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8) Thanks [@belgattitude](https://github.com/belgattitude)! - feat: the results of Kysely and Knex have a column model (`meta.columnModel`) on Postgres, MySQL, MariaDB and SQL Server: name, type, precision, how the values are delivered
  
  - Knex: nothing to do.
  - Kysely: wrap the pool given to the dialect with the new `withColumnModel()`. Already done by `createKyselyMssqlDialect()`.
  - `includeColumns: false`, per query or in `defaultOptions.query`, skips it.
  - The `precision` and `scale` of a `decimal` column type are now optional, see the UPGRADE.md.

### Patch Changes

- [#1652](https://github.com/belgattitude/flowblade/pull/1652) [`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8) Thanks [@belgattitude](https://github.com/belgattitude)! - docs: the package homepage and the README links open the documentation website, `https://flowblade.pages.dev`
- Updated dependencies [[`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8), [`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8)]:
  - @flowblade/core@0.18.0

## 1.3.0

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

## 1.2.0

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

## 1.1.1

### Patch Changes

- Updated dependencies [[`412bec1`](https://github.com/belgattitude/flowblade/commit/412bec158dac972fc2100756b85fc4ebf4b41624)]:
  - @flowblade/core@0.15.0

## 1.1.0

### Minor Changes

- [#1602](https://github.com/belgattitude/flowblade/pull/1602) [`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869) Thanks [@belgattitude](https://github.com/belgattitude)! - Raise the minimum supported Node.js version to 22.23 (`engines.node` is now `>=22.23.0`, it was `>=22.18.0`). Node 24 and 26 are unaffected. No API change.

### Patch Changes

- Updated dependencies [[`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869)]:
  - @flowblade/core@0.14.0

## 1.0.1

### Patch Changes

- Updated dependencies [[`f203cc5`](https://github.com/belgattitude/flowblade/commit/f203cc529dc5569d259df6e120c5dc89ce4f069d)]:
  - @flowblade/core@0.13.0

## 1.0.0

### Major Changes

- [#1592](https://github.com/belgattitude/flowblade/pull/1592) [`df984b4`](https://github.com/belgattitude/flowblade/commit/df984b48259d017e4e5c104d32a2b3a69e96e2b5) Thanks [@belgattitude](https://github.com/belgattitude)! - First stable release: `@flowblade/source-knex` 1.0.0. The API (`KnexDatasource`: `query`, `queryOrThrow`, `queryOne`, `queryOneOrThrow`, `stream`, transactions and savepoints) now follows semver. Its `stream()` throws `QErrors.QueryFailed` / `QErrors.Aborted` like the other datasources.

### Minor Changes

- [#1591](https://github.com/belgattitude/flowblade/pull/1591) [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03) Thanks [@belgattitude](https://github.com/belgattitude)! - `KnexDatasource.stream()` now throws a `QErrors.QueryFailed` (driver error as cause) when the query fails, and a `QErrors.Aborted` (abort reason as cause) when aborted with `signal`, like the Kysely and DuckDB datasources and the `DatasourceInterface` contract. It used to throw a plain `Error` ("Streaming query ... failed: ...").

### Patch Changes

- [#1591](https://github.com/belgattitude/flowblade/pull/1591) [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03) Thanks [@belgattitude](https://github.com/belgattitude)! - `@flowblade/core/datasource` exports helpers to implement a datasource: `getErrorMessage`, `combineSignals`, `createQueryFailure`, `createStreamError`, `createSpanLogger`, `createSavepointName` and `isDriverTransactionConflict`. The Kysely, Knex and DuckDB datasources use them instead of their own copies, no behavior change except that a thrown string is now kept as the error message by Knex and Kysely (it was "Unknown error").

- [#1591](https://github.com/belgattitude/flowblade/pull/1591) [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03) Thanks [@belgattitude](https://github.com/belgattitude)! - JSDoc fixes (misplaced and missing docs in the adapters and `QMeta`). `source-knex` no longer copies the query bindings twice per query. `source-duckdb` resolves the connection lock state once per query instead of three times.
- Updated dependencies [[`4f03e26`](https://github.com/belgattitude/flowblade/commit/4f03e267ea965264eefbd29a3c4a86a290efde73), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03)]:
  - @flowblade/core@0.12.0

## 0.1.3

### Patch Changes

- Updated dependencies [[`36cda40`](https://github.com/belgattitude/flowblade/commit/36cda40d8dbcc4f23e6a51ac5b4c89debd4231a9)]:
  - @flowblade/core@0.11.0

## 0.1.2

### Patch Changes

- [#1545](https://github.com/belgattitude/flowblade/pull/1545) [`b1f9ac4`](https://github.com/belgattitude/flowblade/commit/b1f9ac4325b3e8cdc6e7b9b6c3ed3421b3dc395a) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to logtape to "@logtape/logtape": "^2.4.3"

## 0.1.1

### Patch Changes

- [#1543](https://github.com/belgattitude/flowblade/pull/1543) [`1d35b9b`](https://github.com/belgattitude/flowblade/commit/1d35b9b288bb6f34ba6662f9578f21886a51e5bb) Thanks [@belgattitude](https://github.com/belgattitude)! - No code change: re-release through the CI workflow with npm trusted publishing (first version published manually).
- Updated dependencies [[`1d35b9b`](https://github.com/belgattitude/flowblade/commit/1d35b9b288bb6f34ba6662f9578f21886a51e5bb)]:
  - @flowblade/core@0.10.2

## 0.1.0

### Minor Changes

- [#1542](https://github.com/belgattitude/flowblade/pull/1542) [`4d565aa`](https://github.com/belgattitude/flowblade/commit/4d565aafeddc62169cbc85db3b214c1da26f46c9) Thanks [@belgattitude](https://github.com/belgattitude)! - New `@flowblade/source-knex` package: a Flowblade datasource for Knex (`KnexDatasource`) with `query`, `queryOrThrow`, `queryOne`, `queryOneOrThrow`, `stream`, transactions (isolation level, access mode, retry on conflicts) and savepoints, with the same `QResult`, error and metadata contracts as the Kysely and DuckDB datasources.

### Patch Changes

- Updated dependencies [`0f019c7`]:
  - @flowblade/core@0.10.1

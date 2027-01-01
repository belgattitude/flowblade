# @flowblade/source-kysely

## 1.20.0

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

- [#1720](https://github.com/belgattitude/flowblade/pull/1720) [`7f60ffd`](https://github.com/belgattitude/flowblade/commit/7f60ffd2dc44b97116b5f9603a8eb23e2ee59225) Thanks [@belgattitude](https://github.com/belgattitude)! - Update internal dependencies
- Updated dependencies [[`91981f0`](https://github.com/belgattitude/flowblade/commit/91981f0e3796464ca3103eecb8a7c30123d670ee), [`7f60ffd`](https://github.com/belgattitude/flowblade/commit/7f60ffd2dc44b97116b5f9603a8eb23e2ee59225)]:
  - @flowblade/core@0.23.0

## 1.19.0

### Minor Changes

- [#1702](https://github.com/belgattitude/flowblade/pull/1702) [`aa5f653`](https://github.com/belgattitude/flowblade/commit/aa5f653e0059bae257e5bec96ff8f6bcc431c53a) Thanks [@belgattitude](https://github.com/belgattitude)! - Ship skills for coding agents (Claude Code, Cursor, Codex...) in the package. They explain how to set it up, how to use it, and the mistakes to avoid.
  
  With pnpm 12.11 or newer, run `pnpm approve` to link them. With another package manager, run `npx @tanstack/intent@latest install`. See [Use with coding agents](https://flowblade.pages.dev/docs/coding-agents).

- [#1708](https://github.com/belgattitude/flowblade/pull/1708) [`ccf19b0`](https://github.com/belgattitude/flowblade/commit/ccf19b08e2c1d67023f84ad29eaaf1b4466711aa) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix `TediousConnUtils.fromJdbcDsn()` with special characters in the values, ie: a password with `@`, `&`, `=` or `%`
  
  The password `a&b=c` was cut to `a`, and `p@ss` failed. The values are now used as they are written. If you encoded a password to avoid this (`a%40b` for `a@b`), write the real one: it isn't decoded anymore. See the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/source-kysely/UPGRADE.md#1190).
  
  Updates `@httpx/dsn-parser` to 1.14.0, `@httpx/assert` to 0.20.0 and `@httpx/plain-object` to 2.5.0.
  
  Sizes of this update, with the dependencies:
  
  | Import                              | Before   | After    | Change |
  | ----------------------------------- | -------- | -------- | ------ |
  | Everything, minified                | 91,683 B | 91,457 B | -226 B |
  | Everything, minified and compressed | 24,321 B | 24,223 B | -98 B  |

### Patch Changes

- [#1707](https://github.com/belgattitude/flowblade/pull/1707) [`7b9efbe`](https://github.com/belgattitude/flowblade/commit/7b9efbeb678216357b25a8e10a93372f1992d570) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix `tx.savepoint()` ignoring the `signal` of its transaction while it waits for the connection
  
  In the loop of a `tx.stream()`, the savepoint waits for the end of the stream. The transaction never ended, even aborted, and kept its connection. It now fails with `ABORTED` and is rolled back.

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
  - @flowblade/sql-tag@0.9.0

## 1.18.1

### Patch Changes

- [#1693](https://github.com/belgattitude/flowblade/pull/1693) [`a0e5bac`](https://github.com/belgattitude/flowblade/commit/a0e5bac5964d83f5612d0a59fd6aedb789f6f80b) Thanks [@belgattitude](https://github.com/belgattitude)! - `ds.features.streaming` is `true`: the adapter has `stream()`
- Updated dependencies [[`a0e5bac`](https://github.com/belgattitude/flowblade/commit/a0e5bac5964d83f5612d0a59fd6aedb789f6f80b)]:
  - @flowblade/core@0.21.0

## 1.18.0

### Minor Changes

- [#1690](https://github.com/belgattitude/flowblade/pull/1690) [`68a6c1c`](https://github.com/belgattitude/flowblade/commit/68a6c1cb7634c5e82b717c5f44b2a26332a8c214) Thanks [@belgattitude](https://github.com/belgattitude)! - feat: `ds.features.streamCancellation` tells if the query of an aborted `stream()` can be stopped on the database
  
  Your own datasources must set it when they declare their `features`, see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md).

### Patch Changes

- [#1694](https://github.com/belgattitude/flowblade/pull/1694) [`3f4161c`](https://github.com/belgattitude/flowblade/commit/3f4161c43a614cefbb85d3aa5f8bd56663915431) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix `stream()` waiting forever when its connection is lost on Postgres and MySQL
  
  When the pool is wrapped with `withColumnModel()`, a stream now fails with `QUERY_FAILED` when its connection is lost (ie: the database restarts). With `pg`, it also doesn't stop the process anymore, in a transaction either. Without the wrapper, nothing changes: wrap the pool, or set a `timeout`.
- Updated dependencies [[`68a6c1c`](https://github.com/belgattitude/flowblade/commit/68a6c1cb7634c5e82b717c5f44b2a26332a8c214)]:
  - @flowblade/core@0.20.0

## 1.17.2

### Patch Changes

- [#1687](https://github.com/belgattitude/flowblade/pull/1687) [`06f5454`](https://github.com/belgattitude/flowblade/commit/06f5454f3aadc7c22e263b205ef510a3b93021c4) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix the import of the package without `tarn` and `tedious`
  
  They are only needed for SQL Server, but the package failed to load without them. `createKyselyMssqlDialect()` now loads them when it connects for the first time. When one is missing, the first query fails with a message that says what to install.

## 1.17.1

### Patch Changes

- Updated dependencies [[`62f8846`](https://github.com/belgattitude/flowblade/commit/62f88464b364ac39d0dc09a3fdaf337a0325a2c5)]:
  - @flowblade/core@0.19.0

## 1.17.0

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
  - @flowblade/sql-tag@0.8.1

## 1.16.0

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

## 1.15.0

### Minor Changes

- [#1630](https://github.com/belgattitude/flowblade/pull/1630) [`76a545d`](https://github.com/belgattitude/flowblade/commit/76a545de9db294ff9d696e00e635a7268d9dba40) Thanks [@belgattitude](https://github.com/belgattitude)! - feat: cancel the queries of the other sources on the database when a `CrossQuery` source fails
  
  - `@flowblade/source-kysely`: `stream()` supports `inflightQueryAbortStrategy`, per call or with `defaultOptions.stream` (defaults to the `query` one). With `"cancel query"`, an aborted stream no longer runs on the database until its next chunk. With MySQL, set the `controlConnection` of its dialect: without it, the cancellation needs a free connection of the pool. If you already set it in `defaultOptions.query`, it now applies to the streams, also in a transaction: with Postgres, a cancelled stream fails its transaction, like a cancelled query.
  - `@flowblade/sqlduck`: `kyselySource` cancels its query on the database when another source fails, on an abort and on `close()`. In a transaction, it only stops waiting, whatever the default of the datasource: a cancelled query would fail the transaction. The `inflightQueryAbortStrategy` of the `kyselySource` always wins, set it to `"ignore query"` for the previous behavior. The other sources are aborted with an explicit reason (`Source 'orders' failed`).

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

- [#1629](https://github.com/belgattitude/flowblade/pull/1629) [`7ec166b`](https://github.com/belgattitude/flowblade/commit/7ec166b4ca91d9ebbebb0b930d3493781fcdb39b) Thanks [@belgattitude](https://github.com/belgattitude)! - BREAKING: drop Kysely 0.28, the `kysely` peer dependency is now `^0.29.7` (was `^0.28.10 || ^0.29.0`). Kysely 0.28 ignores the abort signals, and before 0.29.7 a transaction whose `begin` or `rollback` fails never gives its connection back to the pool. See the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/source-kysely/UPGRADE.md#unreleased).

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

## 1.14.3

### Patch Changes

- Updated dependencies [[`8170e97`](https://github.com/belgattitude/flowblade/commit/8170e9763ca01c937e5990091b902fda6a02a9ad)]:
  - @flowblade/sql-tag@0.8.0

## 1.14.2

### Patch Changes

- Updated dependencies [[`412bec1`](https://github.com/belgattitude/flowblade/commit/412bec158dac972fc2100756b85fc4ebf4b41624)]:
  - @flowblade/core@0.15.0

## 1.14.1

### Patch Changes

- Updated dependencies [[`b6ac557`](https://github.com/belgattitude/flowblade/commit/b6ac5573843ca05f688d723130d87e55af0b6380)]:
  - @flowblade/sql-tag@0.7.0

## 1.14.0

### Minor Changes

- [#1602](https://github.com/belgattitude/flowblade/pull/1602) [`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869) Thanks [@belgattitude](https://github.com/belgattitude)! - Raise the minimum supported Node.js version to 22.23 (`engines.node` is now `>=22.23.0`, it was `>=22.18.0`). Node 24 and 26 are unaffected. No API change.

### Patch Changes

- Updated dependencies [[`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869)]:
  - @flowblade/core@0.14.0
  - @flowblade/sql-tag@0.6.0

## 1.13.6

### Patch Changes

- Updated dependencies [[`f203cc5`](https://github.com/belgattitude/flowblade/commit/f203cc529dc5569d259df6e120c5dc89ce4f069d)]:
  - @flowblade/core@0.13.0

## 1.13.5

### Patch Changes

- [#1595](https://github.com/belgattitude/flowblade/pull/1595) [`02d7caf`](https://github.com/belgattitude/flowblade/commit/02d7cafd65baf1d658621d43f1cd18b8d21e29bf) Thanks [@belgattitude](https://github.com/belgattitude)! - Update the `@httpx/*` dependencies (peer ranges raised to the latest patch versions).
- Updated dependencies [[`02d7caf`](https://github.com/belgattitude/flowblade/commit/02d7cafd65baf1d658621d43f1cd18b8d21e29bf)]:
  - @flowblade/core@0.12.1

## 1.13.4

### Patch Changes

- [#1579](https://github.com/belgattitude/flowblade/pull/1579) [`4f03e26`](https://github.com/belgattitude/flowblade/commit/4f03e267ea965264eefbd29a3c4a86a290efde73) Thanks [@belgattitude](https://github.com/belgattitude)! - Add TypeScript variance annotations (`in` / `out`) to generic types (`QResult`, transaction interfaces, `KyselyDatasource`, cross-query types). No runtime change.

- [#1591](https://github.com/belgattitude/flowblade/pull/1591) [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03) Thanks [@belgattitude](https://github.com/belgattitude)! - `@flowblade/core/datasource` exports helpers to implement a datasource: `getErrorMessage`, `combineSignals`, `createQueryFailure`, `createStreamError`, `createSpanLogger`, `createSavepointName` and `isDriverTransactionConflict`. The Kysely, Knex and DuckDB datasources use them instead of their own copies, no behavior change except that a thrown string is now kept as the error message by Knex and Kysely (it was "Unknown error").

- [#1591](https://github.com/belgattitude/flowblade/pull/1591) [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03) Thanks [@belgattitude](https://github.com/belgattitude)! - JSDoc fixes (misplaced and missing docs in the adapters and `QMeta`). `source-knex` no longer copies the query bindings twice per query. `source-duckdb` resolves the connection lock state once per query instead of three times.
- Updated dependencies [[`4f03e26`](https://github.com/belgattitude/flowblade/commit/4f03e267ea965264eefbd29a3c4a86a290efde73), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03)]:
  - @flowblade/core@0.12.0

## 1.13.3

### Patch Changes

- Updated dependencies [[`36cda40`](https://github.com/belgattitude/flowblade/commit/36cda40d8dbcc4f23e6a51ac5b4c89debd4231a9), [`36cda40`](https://github.com/belgattitude/flowblade/commit/36cda40d8dbcc4f23e6a51ac5b4c89debd4231a9)]:
  - @flowblade/core@0.11.0
  - @flowblade/sql-tag@0.5.2

## 1.13.2

### Patch Changes

- [#1545](https://github.com/belgattitude/flowblade/pull/1545) [`b1f9ac4`](https://github.com/belgattitude/flowblade/commit/b1f9ac4325b3e8cdc6e7b9b6c3ed3421b3dc395a) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to logtape to "@logtape/logtape": "^2.4.3"

## 1.13.1

### Patch Changes

- [#1521](https://github.com/belgattitude/flowblade/pull/1521) [`d59afe6`](https://github.com/belgattitude/flowblade/commit/d59afe6b250481eaf6dddab5085475d036bfaa8f) Thanks [@belgattitude](https://github.com/belgattitude)! - Treat SQL Server error 3903 during transaction rollback cleanup as an already-completed rollback. This preserves the original callback or domain rollback error when database logic, such as a trigger, already rolled back the transaction. Other rollback errors remain transaction failures.

## 1.13.0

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

## 1.12.1

### Patch Changes

- [#1506](https://github.com/belgattitude/flowblade/pull/1506) [`a87fc98`](https://github.com/belgattitude/flowblade/commit/a87fc98aac78e75cbe2dff371b626cb6d1cd20ba) Thanks [@belgattitude](https://github.com/belgattitude)! - Update @httpx/plain-object and @httpx/dsn-parser internal deps to latest to reduce install size (esm only)
- Updated dependencies [[`a87fc98`](https://github.com/belgattitude/flowblade/commit/a87fc98aac78e75cbe2dff371b626cb6d1cd20ba)]:
  - @flowblade/core@0.9.1

## 1.12.0

### Minor Changes

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - Add transactions: `transaction()` (returns a QResult) and `transactionOrThrow()`, the callback receives a datasource running its queries in the transaction.
  
  ```typescript
  const {
    data: orderId,
    error,
    meta,
  } = await ds.transaction(
    async (tx) => {
      // insertOrder returns the inserted row (ie: RETURNING id)
      const { data: order } = await tx.queryOneOrThrow(insertOrder);
      await tx.queryOrThrow(insertOrderLines(order.id));
      return order.id;
    },
    {
      name: "createOrder",
      isolationLevel: "serializable",
      // serialization failures are expected, run it again on conflict
      retry: { maxRetries: 3 },
    }
  );
  ```
  
  - Committed when the callback returns, rolled back when it throws or calls `tx.rollback(reason)`.
  - `transaction()` error codes: `ROLLED_BACK` (the thrown error as cause), `TRANSACTION_FAILED` (begin, commit or rollback failed), `TRANSACTION_CONFLICT` (conflicts with a concurrent transaction, after the `retry` attempts) and `ABORTED` (with `signal`, never committed).
  - `transactionOrThrow()` rethrows the callback error as is, or throws `QErrors.TransactionFailed` / `QErrors.TransactionConflict` / `QErrors.Aborted`, an `onError` factory can replace them.
  - The result meta holds a new `transaction` span (`QMetaTransactionSpan`) followed by the spans of the queries run in the transaction.
  
  Core: add `TransactionalDatasourceInterface`, `QErrors.RolledBack`, `QErrors.TransactionFailed`, the `ROLLED_BACK` / `TRANSACTION_FAILED` error codes and `runTransaction()` in `@flowblade/core/datasource` to implement `transaction()` in datasources.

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

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - A failed query in a transaction is never committed, even when handled by the callback (ie: `tx.query()` never throws, or a caught `tx.queryOrThrow()`): the transaction is rolled back with a `TRANSACTION_FAILED` error, the first query error as `cause`.
  
  Most databases abort the transaction on error and silently roll back on commit (ie: Postgres, DuckDB), the transaction would otherwise be reported as committed.
  
  `runTransaction()` handles it for all the datasources: `begin` receives a `TransactionBeginContext` with `onQueryFailed()`, to call (like `addSpan()`) for each failed query of the transaction datasource.

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - Add savepoints, the `onFailedQuery` option and a default transaction datasource type.
  
  - `@flowblade/source-kysely`: `tx.savepoint()` / `tx.savepointOrThrow()`, a part of the transaction rolled back alone (when the callback throws or a query failed in it, unless `onFailedQuery` is "commit": the savepoint is then released), the transaction goes on. `tx.savepointOrThrow()` rethrows after rolling back the savepoint: catch the error for the transaction to go on. Nested savepoints are supported, SQL Server savepoints end with the transaction (no RELEASE).
  - New `onFailedQuery: "rollback" | "commit"` transaction option: "commit" commits after a failed query handled by the callback, for SQL Server or MySQL (a conflict is never committed). Not available on DuckDB, which always aborts the transaction on a failed query.
  - `@flowblade/core`: `TransactionalDatasourceInterface` defaults its transaction datasource to the new `TransactionDatasourceInterface`, add `TransactionSavepointInterface`, `runSavepoint()` and the `savepoint` span (`QMetaSavepointSpan`).

### Patch Changes

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - Transactions wait for the queries not awaited by the callback, and log in core.
  
  - A query started in the callback but not awaited (a bug) now always ends before the commit or rollback, rather than racing it.
  - `@flowblade/core`: `TransactionBeginContext.trackQuery()` (for the datasources to report their queries), and `runTransaction()` logs the transactions with its `log: { logger, source }` param (begin, retries, result), the datasources no longer duplicate it.
  - `@flowblade/source-duckdb`: a query waiting for a transaction on its connection no longer counts the wait in its span `timeMs`, the wait is logged ("waited {lockWaitMs}ms for a transaction").

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - Transaction fixes.
  
  - `@flowblade/core`: an aborted transaction no longer waits for `begin` (ie: a connection of an exhausted pool, a lock): it returns "ABORTED" at once, a transaction begun after the abort is rolled back and the callback never runs.
  - `@flowblade/source-kysely`: `tx.stream()` runs in the transaction even with a query built with `ds.queryBuilder` (it used the builder connection, outside the transaction).
  - `@flowblade/source-duckdb`: only the known DuckDB conflict messages are reported as "TRANSACTION_CONFLICT" (not a constraint violation on a key containing "conflict"), the connection lock is released even when closing a stream fails. Add `isInConnectionTransaction(conn)`.
  - `@flowblade/sqlduck`: the loads run in a `DuckdbDatasource` transaction callback skip their checkpoints (DuckDB can't checkpoint in a transaction, the transaction failed).
- Updated dependencies [[`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`a7def54`](https://github.com/belgattitude/flowblade/commit/a7def54ef0a4e635cc3382b7b1d60bc4512978c2), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`a7def54`](https://github.com/belgattitude/flowblade/commit/a7def54ef0a4e635cc3382b7b1d60bc4512978c2), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db)]:
  - @flowblade/core@0.9.0

## 1.11.1

### Patch Changes

- [#1498](https://github.com/belgattitude/flowblade/pull/1498) [`6508565`](https://github.com/belgattitude/flowblade/commit/65085659d912b2183abf91aef2137bb5a8608775) Thanks [@belgattitude](https://github.com/belgattitude)! - Deprecate `QResult.getOrThrow()`, use the datasource throwing methods instead (they throw the same errors and support the `defaultOptions` error factories):
  
  - `ds.queryOrThrow(query)` instead of `(await ds.query(query)).getOrThrow()`
  - `ds.queryOneOrThrow(query, { defaultValue: null })` instead of `(await ds.queryOne(query)).getOrThrow()`
  
  Add `getDataOrThrow(result, factories)` to `@flowblade/core/datasource`, used by the datasources to implement `queryOrThrow()`.
- Updated dependencies [[`6508565`](https://github.com/belgattitude/flowblade/commit/65085659d912b2183abf91aef2137bb5a8608775)]:
  - @flowblade/core@0.8.0

## 1.11.0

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

- [#1456](https://github.com/belgattitude/flowblade/pull/1456) [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46) Thanks [@belgattitude](https://github.com/belgattitude)! - Set the default `inflightQueryAbortStrategy` with `defaultOptions.query`, next to the other per-method defaults (`defaultOptions.queryOrThrow`, `defaultOptions.queryOneOrThrow`). It's used by `query()` and the methods running it: `queryOrThrow()`, `queryOne()` and `queryOneOrThrow()`.
  
  ```typescript
  const ds = new KyselyDatasource({
    connection: db,
    defaultOptions: {
      query: {
        // 'ignore query' (default) | 'cancel query' | 'kill session'
        inflightQueryAbortStrategy: "cancel query",
      },
    },
  });
  
  // Still overridable per query
  await ds.query(query, { signal, inflightQueryAbortStrategy: "ignore query" });
  ```
  
  The `inflightQueryAbortStrategy` datasource param is deprecated, it still works (`defaultOptions` wins when both are set). New type: `KyselyDatasourceDefaultOptions`.

- [#1456](https://github.com/belgattitude/flowblade/pull/1456) [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46) Thanks [@belgattitude](https://github.com/belgattitude)! - `QResult` data is no longer always an array. It holds either:
  
  - the rows, for `query()`: `QResult<Row[]>`,
  - the row or `null`, for `queryOne()`: `QResult<Row | null>`.
  
  The API stays the same for both:
  
  - `map()` transforms each row of an array, or the single row (`null` is kept as is, the transform isn't called).
  - `InferQResult` infers the data type: `Row[]` or `Row | null`.
  - `getOrThrow()` and `toJsonifiable()` return the data as is (ie: `data: null` for a missing row).
  
  ```typescript
  import type { InferQResult } from "@flowblade/core";
  
  type Row = { id: number; name: string };
  
  const result = await ds.queryOne(
    sql<Row>`SELECT id, name FROM product WHERE id = ${id}`
  );
  const { data: product, error } = result;
  if (error) {
    throw new Error(error.message, { cause: error.cause });
  }
  // product: Row | null
  
  type Product = InferQResult<typeof result>; // Row | null
  
  // map() transforms the row, null is kept as is
  const { data: dto } = result.map((row) => {
    return { ...row, slug: slugify(row.name) };
  });
  // dto: (Row & { slug: string }) | null
  ```
  
  **Migration**: `query()` results are unchanged. Only generic code constrained to arrays (ie: `<T extends QResult<unknown[], QError>>`) needs to widen the constraint to `QResult<unknown, QError>` to accept both shapes. `DatasourceHelpers.toJsonified()` from `@flowblade/source-kysely` already accepts both.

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

## 1.10.1

### Patch Changes

- [#1438](https://github.com/belgattitude/flowblade/pull/1438) [`b1d4d53`](https://github.com/belgattitude/flowblade/commit/b1d4d53abb4c25fbde06c012005c4c09bc434817) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with latest dx, no code change
- Updated dependencies [[`b1d4d53`](https://github.com/belgattitude/flowblade/commit/b1d4d53abb4c25fbde06c012005c4c09bc434817)]:
  - @flowblade/core@0.6.1
  - @flowblade/sql-tag@0.5.1

## 1.10.0

### Minor Changes

- [#1433](https://github.com/belgattitude/flowblade/pull/1433) [`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24) Thanks [@belgattitude](https://github.com/belgattitude)! - Keep the driver error as cause and support aborting queries.
  
  - `query()` failures keep the original driver error as `error.cause` (ie: the SQL Server error `number`), `queryOrThrow()` rethrows with it as error `cause`.
  - `query()` and `stream()` accept an abort `signal`, passed to Kysely. An aborted `query()` returns an error result, an aborted `stream()` throws.
  - New `inflightQueryAbortStrategy` datasource option (overridable per query) to choose what happens to an in-flight query when aborted: `'ignore query'` (Kysely default, keeps running on the database), `'cancel query'` (cancelled on the database, ie: SQL Server) or `'kill session'`.
  - New `logParams` datasource option (default `true`): set it to `false` to leave the query params out of the logs when they might contain sensitive data. Params stay available in the result meta.

- [#1433](https://github.com/belgattitude/flowblade/pull/1433) [`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24) Thanks [@belgattitude](https://github.com/belgattitude)! - Require Node.js `>=22.18.0` (was `>=20.9.0`), aligned with `@flowblade/core`. Node.js 20 is end of life.

### Patch Changes

- [#1433](https://github.com/belgattitude/flowblade/pull/1433) [`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix `KyselyDatasource.stream()` logging.
  
  - A failed stream now only logs the error, it no longer also logs an info `Streaming query "..." executed` message.
  - `affectedRows` in the stream logs is now the number of rows streamed (was always `0`).

- [#1433](https://github.com/belgattitude/flowblade/pull/1433) [`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24) Thanks [@belgattitude](https://github.com/belgattitude)! - Use logtape placeholders in all log messages, the rendered messages are unchanged except the stream success one.
  
  - Error messages are passed as an `errorMessage` property (`Query "{queryName}" failed: {errorMessage}`), a driver message containing `{...}` is no longer read as a placeholder.
  - `stream()` messages use `{queryName}`, the success message now reports the streamed rows: `Streaming query "{queryName}" executed in {timeMs}ms, streamed {affectedRows} row(s)`.
- Updated dependencies [[`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24), [`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24)]:
  - @flowblade/core@0.6.0
  - @flowblade/sql-tag@0.5.0

## 1.9.5

### Patch Changes

- [#1426](https://github.com/belgattitude/flowblade/pull/1426) [`f6feeff`](https://github.com/belgattitude/flowblade/commit/f6feeff1fb3cbb4db2cce8a9b6c1b03e74466984) Thanks [@belgattitude](https://github.com/belgattitude)! - Apply the new shared lint rules (no non-null assertions, no explicit any, exhaustive switches, unused vars...).
  
  - `QResult.map` on a success result whose `data` is `undefined` now returns the error `"mapper: no rows to map"` (was a raw `TypeError` message). Empty results (`[]`) are not affected and still map to `[]`.
  - `queryOrThrow` in `source-duckdb` and `source-kysely` now relies on `QResult.getOrThrow`, error message is unchanged.
  - `sqlduck`: `rowsToColumnsChunks` iterates keys with `for...of`, measured ~7% faster on wide (26 columns) rows.
- Updated dependencies [[`ccef41f`](https://github.com/belgattitude/flowblade/commit/ccef41f2d7ecdef56f06cb9c025804f09c946b4d), [`f6feeff`](https://github.com/belgattitude/flowblade/commit/f6feeff1fb3cbb4db2cce8a9b6c1b03e74466984)]:
  - @flowblade/core@0.5.1
  - @flowblade/sql-tag@0.4.2

## 1.9.4

### Patch Changes

- [#1350](https://github.com/belgattitude/flowblade/pull/1350) [`73ba5db`](https://github.com/belgattitude/flowblade/commit/73ba5dbac9b72d7700ceb14889b83513da7ba615) Thanks [@belgattitude](https://github.com/belgattitude)! - Update `@logtape/logtape` to `^2.4.0` (latest)
- Updated dependencies [[`73ba5db`](https://github.com/belgattitude/flowblade/commit/73ba5dbac9b72d7700ceb14889b83513da7ba615)]:
  - @flowblade/core@0.5.0

## 1.9.3

### Patch Changes

- [#1411](https://github.com/belgattitude/flowblade/pull/1411) [`489125f`](https://github.com/belgattitude/flowblade/commit/489125fd0bf82e9869082f281675d43057327a26) Thanks [@belgattitude](https://github.com/belgattitude)! - Relint code for best practices
- Updated dependencies [[`489125f`](https://github.com/belgattitude/flowblade/commit/489125fd0bf82e9869082f281675d43057327a26)]:
  - @flowblade/core@0.4.3
  - @flowblade/sql-tag@0.4.1

## 1.9.2

### Patch Changes

- [#1395](https://github.com/belgattitude/flowblade/pull/1395) [`b4c728a`](https://github.com/belgattitude/flowblade/commit/b4c728ab8dccac395700a60da494957228817258) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to latest

- [#1395](https://github.com/belgattitude/flowblade/pull/1395) [`b4c728a`](https://github.com/belgattitude/flowblade/commit/b4c728ab8dccac395700a60da494957228817258) Thanks [@belgattitude](https://github.com/belgattitude)! - Add packetSize support in tedious utils (fromJdbcDsn)
- Updated dependencies [[`b4c728a`](https://github.com/belgattitude/flowblade/commit/b4c728ab8dccac395700a60da494957228817258)]:
  - @flowblade/core@0.4.2

## 1.9.1

### Patch Changes

- [#1390](https://github.com/belgattitude/flowblade/pull/1390) [`d92d2a6`](https://github.com/belgattitude/flowblade/commit/d92d2a6b94028ef2571d9ef7b42055f1db8d5089) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to latest 2.3.9
- Updated dependencies [[`d92d2a6`](https://github.com/belgattitude/flowblade/commit/d92d2a6b94028ef2571d9ef7b42055f1db8d5089)]:
  - @flowblade/core@0.4.1

## 1.9.0

### Minor Changes

- [#1385](https://github.com/belgattitude/flowblade/pull/1385) [`55b813c`](https://github.com/belgattitude/flowblade/commit/55b813c92b8b92aa85f66663808b355ef70fff48) Thanks [@belgattitude](https://github.com/belgattitude)! - Move to esm only

### Patch Changes

- Updated dependencies [[`55b813c`](https://github.com/belgattitude/flowblade/commit/55b813c92b8b92aa85f66663808b355ef70fff48)]:
  - @flowblade/core@0.4.0
  - @flowblade/sql-tag@0.4.0

## 1.8.3

### Patch Changes

- [#1381](https://github.com/belgattitude/flowblade/pull/1381) [`582dfa1`](https://github.com/belgattitude/flowblade/commit/582dfa190ba73e340b1fec96800ba4f85c20cb44) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to 2.3.8

## 1.8.2

### Patch Changes

- [#1372](https://github.com/belgattitude/flowblade/pull/1372) [`512e273`](https://github.com/belgattitude/flowblade/commit/512e273a11a0608438fdc29a85bc0578f9e37656) Thanks [@belgattitude](https://github.com/belgattitude)! - Minimum version of logtape to include upstream security fixes
- Updated dependencies [[`512e273`](https://github.com/belgattitude/flowblade/commit/512e273a11a0608438fdc29a85bc0578f9e37656), [`512e273`](https://github.com/belgattitude/flowblade/commit/512e273a11a0608438fdc29a85bc0578f9e37656)]:
  - @flowblade/core@0.3.2
  - @flowblade/sql-tag@0.3.6

## 1.8.1

### Patch Changes

- [#1353](https://github.com/belgattitude/flowblade/pull/1353) [`3f74e46`](https://github.com/belgattitude/flowblade/commit/3f74e46d5006a191ca5c9cf7209136cc8d8b086f) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild using newly pnpm setup
- Updated dependencies [[`3f74e46`](https://github.com/belgattitude/flowblade/commit/3f74e46d5006a191ca5c9cf7209136cc8d8b086f)]:
  - @flowblade/core@0.3.1

## 1.8.0

### Minor Changes

- [#1348](https://github.com/belgattitude/flowblade/pull/1348) [`6740eb1`](https://github.com/belgattitude/flowblade/commit/6740eb102f70af458229237f300fc753058c6c84) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to latest

### Patch Changes

- Updated dependencies [[`6740eb1`](https://github.com/belgattitude/flowblade/commit/6740eb102f70af458229237f300fc753058c6c84)]:
  - @flowblade/core@0.3.0

## 1.7.1

### Patch Changes

- [#1346](https://github.com/belgattitude/flowblade/pull/1346) [`0508230`](https://github.com/belgattitude/flowblade/commit/050823071af28214b351f393d3f270bacc9acf1c) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with latest tsdown, modernize monorepo

- Updated dependencies [[`0508230`](https://github.com/belgattitude/flowblade/commit/050823071af28214b351f393d3f270bacc9acf1c)]:
  - @flowblade/sql-tag@0.3.5
  - @flowblade/core@0.2.30

## 1.7.0

### Minor Changes

- [`1014b7b`](https://github.com/belgattitude/flowblade/commit/1014b7bb01fe6db48d1d675d3f7b10cec6fcc531) Thanks [@belgattitude](https://github.com/belgattitude)! - Update logtape minimum version to 2.3.0

## 1.6.2

### Patch Changes

- [#1293](https://github.com/belgattitude/flowblade/pull/1293) [`7e3e040`](https://github.com/belgattitude/flowblade/commit/7e3e0406d42e762c0dd9ffd93a263271d16bed79) Thanks [@belgattitude](https://github.com/belgattitude)! - Allow tedious ^20 as optional peer dependency

- [#1293](https://github.com/belgattitude/flowblade/pull/1293) [`7e3e040`](https://github.com/belgattitude/flowblade/commit/7e3e0406d42e762c0dd9ffd93a263271d16bed79) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to logtape to 2.2.4

## 1.6.1

### Patch Changes

- [#1271](https://github.com/belgattitude/flowblade/pull/1271) [`b51dafb`](https://github.com/belgattitude/flowblade/commit/b51dafbf953f233b58929bbd96c91807b4916b63) Thanks [@belgattitude](https://github.com/belgattitude)! - Minimum logtape is now 2.2.2 in peer-deps

  ```
  @logtape/logtape                   ^2.2.1  →  ^2.2.2
  ```

## 1.6.0

### Minor Changes

- [#1266](https://github.com/belgattitude/flowblade/pull/1266) [`8ca2065`](https://github.com/belgattitude/flowblade/commit/8ca206543d265375ed3347c73e8005af52657b9f) Thanks [@belgattitude](https://github.com/belgattitude)! - Allow tedious 20

## 1.5.0

### Minor Changes

- [#1244](https://github.com/belgattitude/flowblade/pull/1244) [`62b0d71`](https://github.com/belgattitude/flowblade/commit/62b0d71f02fa7290f94c2b55421b1842f722ce5d) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to logtape 2.2.0

## 1.4.3

### Patch Changes

- [#1234](https://github.com/belgattitude/flowblade/pull/1234) [`cef0302`](https://github.com/belgattitude/flowblade/commit/cef0302fe1fc22a14ffde17b1ece579c6d697ddf) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to latest logtape 2.1.5

## 1.4.2

### Patch Changes

- [#1221](https://github.com/belgattitude/flowblade/pull/1221) [`b6685b5`](https://github.com/belgattitude/flowblade/commit/b6685b533cb0e28486be13a036ae11ba50c339da) Thanks [@belgattitude](https://github.com/belgattitude)! - To latest logtape

## 1.4.1

### Patch Changes

- [#1165](https://github.com/belgattitude/flowblade/pull/1165) [`a07f4bf`](https://github.com/belgattitude/flowblade/commit/a07f4bfcf022c17990fe401fbb021a4bd9b62874) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to v2.1.0

## 1.4.0

### Minor Changes

- [#1144](https://github.com/belgattitude/flowblade/pull/1144) [`029ccad`](https://github.com/belgattitude/flowblade/commit/029ccada73f076c5575055dc65134e3ce8d43131) Thanks [@belgattitude](https://github.com/belgattitude)! - Allow kysely 0.29

## 1.3.5

### Patch Changes

- [#1132](https://github.com/belgattitude/flowblade/pull/1132) [`8900220`](https://github.com/belgattitude/flowblade/commit/8900220af07074476d8bad7534eee2cb3918872d) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild using tsdown 0.22

- Updated dependencies [[`8900220`](https://github.com/belgattitude/flowblade/commit/8900220af07074476d8bad7534eee2cb3918872d)]:
  - @flowblade/sql-tag@0.3.4
  - @flowblade/core@0.2.29

## 1.3.4

### Patch Changes

- [#1121](https://github.com/belgattitude/flowblade/pull/1121) [`875dd44`](https://github.com/belgattitude/flowblade/commit/875dd44d61913a6e6c937327c2814e0f1de09ad4) Thanks [@belgattitude](https://github.com/belgattitude)! - logtape to ^2.0.7

## 1.3.3

### Patch Changes

- [#1057](https://github.com/belgattitude/flowblade/pull/1057) [`288c156`](https://github.com/belgattitude/flowblade/commit/288c15627d965196984ae26623cf39b4c2e18742) Thanks [@belgattitude](https://github.com/belgattitude)! - Correctly expose the query error message in the logger

## 1.3.2

### Patch Changes

- [#1054](https://github.com/belgattitude/flowblade/pull/1054) [`8ff8837`](https://github.com/belgattitude/flowblade/commit/8ff8837c2e344c2c413e5a33f227e0da7c3f5633) Thanks [@belgattitude](https://github.com/belgattitude)! - Add logging to stream method

- [#1054](https://github.com/belgattitude/flowblade/pull/1054) [`8ff8837`](https://github.com/belgattitude/flowblade/commit/8ff8837c2e344c2c413e5a33f227e0da7c3f5633) Thanks [@belgattitude](https://github.com/belgattitude)! - Refactor DatasourceStreamOptions into QueryStreamOptions with name support

- Updated dependencies [[`8ff8837`](https://github.com/belgattitude/flowblade/commit/8ff8837c2e344c2c413e5a33f227e0da7c3f5633)]:
  - @flowblade/core@0.2.28

## 1.3.1

### Patch Changes

- [#1052](https://github.com/belgattitude/flowblade/pull/1052) [`094de6f`](https://github.com/belgattitude/flowblade/commit/094de6fc7ad40821ed347e2424b7415ed75aab5b) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild using latest tsdown

- Updated dependencies [[`094de6f`](https://github.com/belgattitude/flowblade/commit/094de6fc7ad40821ed347e2424b7415ed75aab5b)]:
  - @flowblade/sql-tag@0.3.3
  - @flowblade/core@0.2.27

## 1.3.0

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

### Patch Changes

- [#1021](https://github.com/belgattitude/flowblade/pull/1021) [`a3829ed`](https://github.com/belgattitude/flowblade/commit/a3829ed309881a4d501db2241a0bd7e74eb63790) Thanks [@belgattitude](https://github.com/belgattitude)! - Properly extract error message when using multine queries with tedious

## 1.2.3

### Patch Changes

- [#1018](https://github.com/belgattitude/flowblade/pull/1018) [`5889baa`](https://github.com/belgattitude/flowblade/commit/5889baa123a53dfd2a917ab4d70040726c32418b) Thanks [@belgattitude](https://github.com/belgattitude)! - Build with latest tsdown 0.21.1

- [#1018](https://github.com/belgattitude/flowblade/pull/1018) [`5889baa`](https://github.com/belgattitude/flowblade/commit/5889baa123a53dfd2a917ab4d70040726c32418b) Thanks [@belgattitude](https://github.com/belgattitude)! - Tested kysely with latest version 0.28.11

- Updated dependencies [[`5889baa`](https://github.com/belgattitude/flowblade/commit/5889baa123a53dfd2a917ab4d70040726c32418b)]:
  - @flowblade/sql-tag@0.3.2
  - @flowblade/core@0.2.26

## 1.2.2

### Patch Changes

- [#1004](https://github.com/belgattitude/flowblade/pull/1004) [`95303b9`](https://github.com/belgattitude/flowblade/commit/95303b9bbe8194e1b0018d4db0418b6933186538) Thanks [@belgattitude](https://github.com/belgattitude)! - Update kysely to 0.28.10

## 1.2.1

### Patch Changes

- Updated dependencies [[`1067e72`](https://github.com/belgattitude/flowblade/commit/1067e72ea26c4cc1e4268a160fbaee72fbb4b8b4)]:
  - @flowblade/sql-tag@0.3.0
  - @flowblade/core@0.2.25

## 1.2.0

### Minor Changes

- [#971](https://github.com/belgattitude/flowblade/pull/971) [`fba8cf0`](https://github.com/belgattitude/flowblade/commit/fba8cf0d13ffb1225cad6895a39447d5255befc7) Thanks [@belgattitude](https://github.com/belgattitude)! - Add convenience method queryOrThrow

### Patch Changes

- Updated dependencies [[`fba8cf0`](https://github.com/belgattitude/flowblade/commit/fba8cf0d13ffb1225cad6895a39447d5255befc7)]:
  - @flowblade/core@0.2.25

## 1.1.0

### Minor Changes

- [#970](https://github.com/belgattitude/flowblade/pull/970) [`33641ee`](https://github.com/belgattitude/flowblade/commit/33641eea6b411d8e0b5650f4c3ddb28f3017a39a) Thanks [@belgattitude](https://github.com/belgattitude)! - Expose QResult class and QError type

### Patch Changes

- [#969](https://github.com/belgattitude/flowblade/pull/969) [`704de76`](https://github.com/belgattitude/flowblade/commit/704de76a464fcfd0c8b0a30cc6460038bb80e54a) Thanks [@belgattitude](https://github.com/belgattitude)! - Move valibot as regular dep

- [#967](https://github.com/belgattitude/flowblade/pull/967) [`d9403ae`](https://github.com/belgattitude/flowblade/commit/d9403ae24963728d7ecd8afe25e320c9a6eed074) Thanks [@belgattitude](https://github.com/belgattitude)! - Moved @flowblade/core and @flowblade/sql-tag to regular deps instead of peer deps

## 1.0.0

### Patch Changes

- Updated dependencies [[`ffc7285`](https://github.com/belgattitude/flowblade/commit/ffc7285ba0addad8b1776d47e101fe42c1742d57)]:
  - @flowblade/sql-tag@0.2.0
  - @flowblade/core@0.2.24

## 0.17.2

### Patch Changes

- [#964](https://github.com/belgattitude/flowblade/pull/964) [`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8) Thanks [@belgattitude](https://github.com/belgattitude)! - Replace tsup by tsdown to build packages

- [#964](https://github.com/belgattitude/flowblade/pull/964) [`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8) Thanks [@belgattitude](https://github.com/belgattitude)! - Add bun support tests (unit & e2e)

- Updated dependencies [[`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8), [`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8)]:
  - @flowblade/sql-tag@0.1.18
  - @flowblade/core@0.2.24

## 0.17.1

### Patch Changes

- [#957](https://github.com/belgattitude/flowblade/pull/957) [`1d5aa8e`](https://github.com/belgattitude/flowblade/commit/1d5aa8e3514c78ab8018089001f33eabcece9fda) Thanks [@belgattitude](https://github.com/belgattitude)! - Use Date.now() rather than performance.now() for internal spans

- Updated dependencies [[`1d5aa8e`](https://github.com/belgattitude/flowblade/commit/1d5aa8e3514c78ab8018089001f33eabcece9fda), [`1d5aa8e`](https://github.com/belgattitude/flowblade/commit/1d5aa8e3514c78ab8018089001f33eabcece9fda), [`1d5aa8e`](https://github.com/belgattitude/flowblade/commit/1d5aa8e3514c78ab8018089001f33eabcece9fda), [`1d5aa8e`](https://github.com/belgattitude/flowblade/commit/1d5aa8e3514c78ab8018089001f33eabcece9fda), [`1d5aa8e`](https://github.com/belgattitude/flowblade/commit/1d5aa8e3514c78ab8018089001f33eabcece9fda)]:
  - @flowblade/core@0.2.23

## 0.17.0

### Minor Changes

- [#951](https://github.com/belgattitude/flowblade/pull/951) [`b3df6f8`](https://github.com/belgattitude/flowblade/commit/b3df6f8f3cbc7b5bbc83f075b8ab90c51acfee24) Thanks [@belgattitude](https://github.com/belgattitude)! - Add streaming capabilities

  ```typescript
  import { KyselyDatasource } from "@flowblade/source-kysely";

  const ds = new KyselyDatasource({ db });
  const query = ds.queryBuilder // This gives access to Kysely expression builder
    .selectFrom("brand as b")
    .select(["b.id", "b.name"]);

  const stream = ds.stream(query, {
    // Chunksize used when reading the database
    // @default undefined
    chunkSize: undefined,
  });

  for await (const brand of stream) {
    console.log(brand.name);
    if (brand.name === "Something") {
      // Breaking or returning before the stream has ended will release
      // the database connection and invalidate the stream.
      break;
    }
  }
  ```

### Patch Changes

- Updated dependencies [[`b3df6f8`](https://github.com/belgattitude/flowblade/commit/b3df6f8f3cbc7b5bbc83f075b8ab90c51acfee24)]:
  - @flowblade/core@0.2.22

## 0.16.0

### Minor Changes

- [#929](https://github.com/belgattitude/flowblade/pull/929) [`6ffc26d`](https://github.com/belgattitude/flowblade/commit/6ffc26d4a9248ef83993a59a6723eb93cbbdd796) Thanks [@belgattitude](https://github.com/belgattitude)! - Add support for withPlugins, withoutPlugins, withSchema and withTables in query builder

## 0.15.11

### Patch Changes

- [#922](https://github.com/belgattitude/flowblade/pull/922) [`3e2633f`](https://github.com/belgattitude/flowblade/commit/3e2633fd49b53af2b0a5c446b741d61dbc7a224b) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with esbuild 0.27.1

- [#924](https://github.com/belgattitude/flowblade/pull/924) [`15bdbd4`](https://github.com/belgattitude/flowblade/commit/15bdbd42bd8d904b13e8eb7629139a409cf56026) Thanks [@belgattitude](https://github.com/belgattitude)! - Update internal @httpx packages

- Updated dependencies [[`3e2633f`](https://github.com/belgattitude/flowblade/commit/3e2633fd49b53af2b0a5c446b741d61dbc7a224b), [`15bdbd4`](https://github.com/belgattitude/flowblade/commit/15bdbd42bd8d904b13e8eb7629139a409cf56026)]:
  - @flowblade/sql-tag@0.1.17
  - @flowblade/core@0.2.21

## 0.15.10

### Patch Changes

- [`d878ad8`](https://github.com/belgattitude/flowblade/commit/d878ad8579dae8ff202377df99693b139e5c2fee) Thanks [@belgattitude](https://github.com/belgattitude)! - Use latest typescript-result

  Re-release https://github.com/belgattitude/flowblade/pull/915

- Updated dependencies [[`d878ad8`](https://github.com/belgattitude/flowblade/commit/d878ad8579dae8ff202377df99693b139e5c2fee)]:
  - @flowblade/core@0.2.20

## 0.15.9

### Patch Changes

- [#915](https://github.com/belgattitude/flowblade/pull/915) [`22f1611`](https://github.com/belgattitude/flowblade/commit/22f1611702d8cd8cba2549cfb1d41e8ebaafbedf) Thanks [@belgattitude](https://github.com/belgattitude)! - Support for latest typescript-result

- Updated dependencies [[`22f1611`](https://github.com/belgattitude/flowblade/commit/22f1611702d8cd8cba2549cfb1d41e8ebaafbedf)]:
  - @flowblade/core@0.2.19

## 0.15.8

### Patch Changes

- [#870](https://github.com/belgattitude/flowblade/pull/870) [`3cff1d0`](https://github.com/belgattitude/flowblade/commit/3cff1d0c37fde777341a12b596c4ccafb05bae4e) Thanks [@belgattitude](https://github.com/belgattitude)! - No code change, republish from CI

- Updated dependencies [[`3cff1d0`](https://github.com/belgattitude/flowblade/commit/3cff1d0c37fde777341a12b596c4ccafb05bae4e)]:
  - @flowblade/core@0.2.18
  - @flowblade/sql-tag@0.1.16

## 0.15.7

### Patch Changes

- [#840](https://github.com/belgattitude/flowblade/pull/840) [`55160db`](https://github.com/belgattitude/flowblade/commit/55160db8ae25f01829e8b4a3a80ee8d5183113dd) Thanks [@belgattitude](https://github.com/belgattitude)! - Update type-fest dependency

- Updated dependencies [[`55160db`](https://github.com/belgattitude/flowblade/commit/55160db8ae25f01829e8b4a3a80ee8d5183113dd)]:
  - @flowblade/core@0.2.17

## 0.15.6

### Patch Changes

- [#716](https://github.com/belgattitude/flowblade/pull/716) [`96ca8a7`](https://github.com/belgattitude/flowblade/commit/96ca8a7dc0e81b8fcecc125d9ce546a5e74c50d5) Thanks [@belgattitude](https://github.com/belgattitude)! - Bump kysely minimum version to 0.28.5

## 0.15.5

### Patch Changes

- [#685](https://github.com/belgattitude/flowblade/pull/685) [`4e9c0df`](https://github.com/belgattitude/flowblade/commit/4e9c0dfedd695d6a27df99f17318029bf298a7cb) Thanks [@belgattitude](https://github.com/belgattitude)! - Minimum kysely version to ^0.28.3

- Updated dependencies [[`4e9c0df`](https://github.com/belgattitude/flowblade/commit/4e9c0dfedd695d6a27df99f17318029bf298a7cb)]:
  - @flowblade/core@0.2.16

## 0.15.4

### Patch Changes

- [#678](https://github.com/belgattitude/flowblade/pull/678) [`8a77da6`](https://github.com/belgattitude/flowblade/commit/8a77da6a2e12880e5655c3efdd7185822c99589a) Thanks [@belgattitude](https://github.com/belgattitude)! - Drop node 18.x, requires node 20.9.0 or higher and add node 24.x to the CI.

- Updated dependencies [[`8a77da6`](https://github.com/belgattitude/flowblade/commit/8a77da6a2e12880e5655c3efdd7185822c99589a)]:
  - @flowblade/sql-tag@0.1.15
  - @flowblade/core@0.2.14

## 0.15.3

### Patch Changes

- [#675](https://github.com/belgattitude/flowblade/pull/675) [`c6d039d`](https://github.com/belgattitude/flowblade/commit/c6d039d711436155620c8469ba16e048341c488d) Thanks [@belgattitude](https://github.com/belgattitude)! - Fiw missing updateTable in kysely

## 0.15.2

### Patch Changes

- [#669](https://github.com/belgattitude/flowblade/pull/669) [`d1daef2`](https://github.com/belgattitude/flowblade/commit/d1daef252b3761d6ad39ea4cc5e4313e2e73e393) Thanks [@belgattitude](https://github.com/belgattitude)! - Export missing QResultJsonifiable type

- Updated dependencies [[`d1daef2`](https://github.com/belgattitude/flowblade/commit/d1daef252b3761d6ad39ea4cc5e4313e2e73e393)]:
  - @flowblade/core@0.2.13

## 0.15.1

### Patch Changes

- [#667](https://github.com/belgattitude/flowblade/pull/667) [`d568d76`](https://github.com/belgattitude/flowblade/commit/d568d76e104ad656c96638228089a036aaf9b7a8) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix QResult.map inference

- Updated dependencies [[`d568d76`](https://github.com/belgattitude/flowblade/commit/d568d76e104ad656c96638228089a036aaf9b7a8)]:
  - @flowblade/core@0.2.12

## 0.15.0

### Minor Changes

- [#665](https://github.com/belgattitude/flowblade/pull/665) [`b95ca5c`](https://github.com/belgattitude/flowblade/commit/b95ca5c9d73ccb07b299028a4ec1f6846adaef84) Thanks [@belgattitude](https://github.com/belgattitude)! - Export KyselyMssqlDialectParams and KyselyMssqlPoolOptions types

## 0.14.5

### Patch Changes

- Updated dependencies [[`a0b28d6`](https://github.com/belgattitude/flowblade/commit/a0b28d6091190cb81527f549df8e10f8a7e89b08)]:
  - @flowblade/sql-tag@0.1.14
  - @flowblade/core@0.2.11

## 0.14.4

### Patch Changes

- Updated dependencies [[`a30f5e3`](https://github.com/belgattitude/flowblade/commit/a30f5e3ce23d18e9a9291b9cf3dd319dd3e40786)]:
  - @flowblade/sql-tag@0.1.13
  - @flowblade/core@0.2.11

## 0.14.3

### Patch Changes

- [#658](https://github.com/belgattitude/flowblade/pull/658) [`fb12c6e`](https://github.com/belgattitude/flowblade/commit/fb12c6ef77f87df6aea105018ecd19d1e77e52fc) Thanks [@belgattitude](https://github.com/belgattitude)! - Doc fixes

- Updated dependencies [[`fb12c6e`](https://github.com/belgattitude/flowblade/commit/fb12c6ef77f87df6aea105018ecd19d1e77e52fc)]:
  - @flowblade/core@0.2.11

## 0.14.2

### Patch Changes

- [#652](https://github.com/belgattitude/flowblade/pull/652) [`092d4a0`](https://github.com/belgattitude/flowblade/commit/092d4a055202723520ad49c507b2b66fac7739e3) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with tsup 8.5.0

- Updated dependencies [[`092d4a0`](https://github.com/belgattitude/flowblade/commit/092d4a055202723520ad49c507b2b66fac7739e3)]:
  - @flowblade/sql-tag@0.1.12
  - @flowblade/core@0.2.10

## 0.14.1

### Patch Changes

- [#643](https://github.com/belgattitude/flowblade/pull/643) [`8733fad`](https://github.com/belgattitude/flowblade/commit/8733fada4a93582e499f5533755a033af2bc49f7) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with latest esbuild 0.25.4

- Updated dependencies [[`8733fad`](https://github.com/belgattitude/flowblade/commit/8733fada4a93582e499f5533755a033af2bc49f7)]:
  - @flowblade/sql-tag@0.1.11
  - @flowblade/core@0.2.9

## 0.14.0

### Minor Changes

- [#569](https://github.com/belgattitude/flowblade/pull/569) [`bb6ade5`](https://github.com/belgattitude/flowblade/commit/bb6ade5457cc04a7e388f227d67ff3a1689f60d3) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to kysely 0.28.0, see https://github.com/kysely-org/kysely/releases/tag/0.28.0

  ## BC changes

  Update the createKyselyMssqlDialect to use the new constructor and move validateConnections and resetConnectionsOnRelease to the dialectConfig.

  ```typescript
  const dialect = createKyselyMssqlDialect({
    tediousConfig: config,
    poolOptions: {
      min: 0,
      max: 10,
      propagateCreateError: true,
    },
    dialectConfig: {
      validateConnections: false,
      resetConnectionsOnRelease: false,
    },
  });
  ```

## 0.13.12

### Patch Changes

- Updated dependencies [[`9b02388`](https://github.com/belgattitude/flowblade/commit/9b023886645a2f8ba86f1b90f21eaae46c54fb15)]:
  - @flowblade/sql-tag@0.1.10
  - @flowblade/core@0.2.8

## 0.13.11

### Patch Changes

- [#337](https://github.com/belgattitude/flowblade/pull/337) [`a4c0261`](https://github.com/belgattitude/flowblade/commit/a4c02616b082b244fc095ff97086a40f15545019) Thanks [@belgattitude](https://github.com/belgattitude)! - Update browserslist baseline

- Updated dependencies [[`a4c0261`](https://github.com/belgattitude/flowblade/commit/a4c02616b082b244fc095ff97086a40f15545019)]:
  - @flowblade/sql-tag@0.1.9
  - @flowblade/core@0.2.8

## 0.13.10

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

## 0.13.9

### Patch Changes

- Updated dependencies [[`1a5cf14`](https://github.com/belgattitude/flowblade/commit/1a5cf14e3db80e086301cf588c5c49a3076ec8af), [`1a5cf14`](https://github.com/belgattitude/flowblade/commit/1a5cf14e3db80e086301cf588c5c49a3076ec8af)]:
  - @flowblade/core@0.2.6

## 0.13.8

### Patch Changes

- [#289](https://github.com/belgattitude/flowblade/pull/289) [`584220a`](https://github.com/belgattitude/flowblade/commit/584220ab956284025422258de4779702c375b8c7) Thanks [@belgattitude](https://github.com/belgattitude)! - BC: refactor createKyselySqlServerDialect to createKyselyMssqlDialect

- [#289](https://github.com/belgattitude/flowblade/pull/289) [`584220a`](https://github.com/belgattitude/flowblade/commit/584220ab956284025422258de4779702c375b8c7) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix issue when bundling createKyselyMssqlDialect with nextjs

## 0.13.7

### Patch Changes

- Updated dependencies [[`067a968`](https://github.com/belgattitude/flowblade/commit/067a968759302e5e5a70c45363754a77b1301f24)]:
  - @flowblade/sql-tag@0.1.7

## 0.13.6

### Patch Changes

- Updated dependencies [[`2c61d77`](https://github.com/belgattitude/flowblade/commit/2c61d77025259157fe2e4e4917f52682dcd578aa), [`0bcf17a`](https://github.com/belgattitude/flowblade/commit/0bcf17a9eff68ad6b6eebbbb6a36354ed3f5abe4)]:
  - @flowblade/sql-tag@0.1.6
  - @flowblade/core@0.2.5

## 0.13.5

### Patch Changes

- Updated dependencies [[`4099ebb`](https://github.com/belgattitude/flowblade/commit/4099ebb434deaa1094c27cda0247b35e2d5ee325)]:
  - @flowblade/sql-tag@0.1.5

## 0.13.4

### Patch Changes

- Updated dependencies [[`93f3cb0`](https://github.com/belgattitude/flowblade/commit/93f3cb07c44a37ce608720bd7dd28200a1e2d790)]:
  - @flowblade/core@0.2.4

## 0.13.3

### Patch Changes

- [#270](https://github.com/belgattitude/flowblade/pull/270) [`389491e`](https://github.com/belgattitude/flowblade/commit/389491e37a918d441ac574aac3ebb0700ba02d79) Thanks [@belgattitude](https://github.com/belgattitude)! - Patch version but a lot of BC for datasource components

- Updated dependencies [[`389491e`](https://github.com/belgattitude/flowblade/commit/389491e37a918d441ac574aac3ebb0700ba02d79)]:
  - @flowblade/sql-tag@0.1.4
  - @flowblade/core@0.2.3

## 0.13.2

### Patch Changes

- [#250](https://github.com/belgattitude/flowblade/pull/250) [`bbacdbf`](https://github.com/belgattitude/flowblade/commit/bbacdbff458c079df721db6241c3ff042c1c0e16) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix last release

- Updated dependencies [[`bbacdbf`](https://github.com/belgattitude/flowblade/commit/bbacdbff458c079df721db6241c3ff042c1c0e16)]:
  - @flowblade/core@0.2.2

## 0.13.1

### Patch Changes

- [`546c69f`](https://github.com/belgattitude/flowblade/commit/546c69f7d52aa28ca0386b8076abc4ddd531afbb) - Republish

- Updated dependencies [[`1f9ad6c`](https://github.com/belgattitude/flowblade/commit/1f9ad6cb5ba87a4299066a41af383e74865c6a3b), [`546c69f`](https://github.com/belgattitude/flowblade/commit/546c69f7d52aa28ca0386b8076abc4ddd531afbb)]:
  - @flowblade/core@0.2.1

## 0.13.0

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

## 0.12.0

### Minor Changes

- [#241](https://github.com/belgattitude/flowblade/pull/241) [`f7ab188`](https://github.com/belgattitude/flowblade/commit/f7ab1881c1c7fdc8571c96cf09c49ad9387ed8f9) Thanks [@belgattitude](https://github.com/belgattitude)! - Support new Kysely validateConnections and resetConnectionOnRelease options.

  **Warning this release contains a breaking change**

  - [x] Kysely minimum supported version is ^0.27.5.
  - [x] createKyselySqlServerDialect signature refactored

  ```typescript
  import { default as Tedious } from "tedious";
  import {
    TediousConnUtils,
    createKyselySqlServerDialect,
  } from "@flowblade/source-kysely";

  const jdbcDsn =
    "sqlserver://localhost:1433;database=db;user=sa;password=pwd;trustServerCertificate=true;encrypt=false";
  const tediousConfig = TediousConnUtils.fromJdbcDsn(jdbcDsn);

  const dialect = createKyselySqlServerDialect({
    tediousConfig,
    // 👉 Optional tarn pool options
    poolOptions: {
      min: 0, // Minimum number of connections, default 0
      max: 10, // Minimum number of connections, default 10
      validateConnections: true, // Revalidate new connections, default true
      propagateCreateError: false, // Exit immediately if true, default false
      log: (msg) => console.log(msg), // Custom logger, default noop
    },
    // 👉 Optional tarn pool options
    dialectConfig: {
      // 👉 Reset connection on pool release, default true
      resetConnectionOnRelease: true,
      // 👉 Example based on https://github.com/kysely-org/kysely/issues/1161#issuecomment-2384539764
      tediousTypes: { ...Tedious.TYPES, NVarChar: Tedious.TYPES.VarChar },
    },
  });

  const db = new Kysely<DB>({
    dialect,
  });
  ```

## 0.11.0

### Minor Changes

- [#114](https://github.com/belgattitude/flowblade/pull/114) [`ed4c6bf`](https://github.com/belgattitude/flowblade/commit/ed4c6bf9b5997d497faa74ff584e971cf7829308) Thanks [@belgattitude](https://github.com/belgattitude)! - Expose InferQueryResultData and InferAsyncQueryResultData type helpers

## 0.10.0

### Minor Changes

- [#95](https://github.com/belgattitude/flowblade/pull/95) [`fc09914`](https://github.com/belgattitude/flowblade/commit/fc0991492a5a9d07d99aad24b1ee3d1f7c615c83) Thanks [@belgattitude](https://github.com/belgattitude)! - Add queryInfo metadata

## 0.9.0

### Minor Changes

- [#91](https://github.com/belgattitude/flowblade/pull/91) [`f5b2c01`](https://github.com/belgattitude/flowblade/commit/f5b2c01d15a13e042916404284c96a2705a8c545) Thanks [@belgattitude](https://github.com/belgattitude)! - Export convenience AsyncQueryResult type

## 0.8.0

### Minor Changes

- [#82](https://github.com/belgattitude/flowblade/pull/82) [`cb01bef`](https://github.com/belgattitude/flowblade/commit/cb01bef93a01a366ef4229bcc13f2091a7ea1586) Thanks [@belgattitude](https://github.com/belgattitude)! - Refactor! rename eb() to queryBuilder getter

## 0.7.0

### Minor Changes

- [#80](https://github.com/belgattitude/flowblade/pull/80) [`f7efa65`](https://github.com/belgattitude/flowblade/commit/f7efa65382e1b1a1642582f0c31145806d905282) Thanks [@belgattitude](https://github.com/belgattitude)! - query and queryRaw don't throw, but return a QueryResutError

## 0.6.1

### Patch Changes

- [`d0590da`](https://github.com/belgattitude/flowblade/commit/d0590dac858757b8479371ff6c8af131acdbfcc7) Thanks [@belgattitude](https://github.com/belgattitude)! - Make DatasourceResult.meta optional

## 0.6.0

### Minor Changes

- [#77](https://github.com/belgattitude/flowblade/pull/77) [`905c549`](https://github.com/belgattitude/flowblade/commit/905c5495e20ceee3121b64e820c9185719978406) Thanks [@belgattitude](https://github.com/belgattitude)! - Export DatasourceResult type

## 0.5.0

### Minor Changes

- [#74](https://github.com/belgattitude/flowblade/pull/74) [`751aec1`](https://github.com/belgattitude/flowblade/commit/751aec1ab2801815a05ff778eea79e952214da89) Thanks [@belgattitude](https://github.com/belgattitude)! - Refactor!: rename createKyselyMssqlDialect into createKyselySqlServerDialect

- [#72](https://github.com/belgattitude/flowblade/pull/72) [`07babdd`](https://github.com/belgattitude/flowblade/commit/07babddf52d186c9994731835d038615e338d657) Thanks [@belgattitude](https://github.com/belgattitude)! - Expose kysely expression builder 'KyselyDatasource.eb()'

- [#72](https://github.com/belgattitude/flowblade/pull/72) [`07babdd`](https://github.com/belgattitude/flowblade/commit/07babddf52d186c9994731835d038615e338d657) Thanks [@belgattitude](https://github.com/belgattitude)! - Improve error, add Error.cause

## 0.4.0

### Minor Changes

- [#69](https://github.com/belgattitude/flowblade/pull/69) [`40b1eba`](https://github.com/belgattitude/flowblade/commit/40b1eba863dd12b7c9c4187b658b9d4158589451) Thanks [@belgattitude](https://github.com/belgattitude)! - Improve e2e test to run on sql-server

## 0.3.0

### Minor Changes

- [`6967b73`](https://github.com/belgattitude/flowblade/commit/6967b73057c2f7297377951c5bebd9fbcac93115) - BC: rename executor into datasource + expose underlying connection

## 0.2.0

### Minor Changes

- [`e1b1753`](https://github.com/belgattitude/flowblade/commit/e1b1753100361d67995f73abf4cb3faeddaccb46) - Add queryRaw to KyselyExecutor

## 0.1.0

### Minor Changes

- [#63](https://github.com/belgattitude/flowblade/pull/63) [`0cccb60`](https://github.com/belgattitude/flowblade/commit/0cccb602d81f47a2827b8a3461a798f7f3ec38e8) Thanks [@belgattitude](https://github.com/belgattitude)! - Add tediousTypes param for createKyselyDialect

## 0.0.2

### Patch Changes

- [#61](https://github.com/belgattitude/flowblade/pull/61) [`0c93ad0`](https://github.com/belgattitude/flowblade/commit/0c93ad0c8d7711432937446fe76012fa8413527e) Thanks [@belgattitude](https://github.com/belgattitude)! - Stabilize TediousConnUtils and createKyselyMssqlDialect

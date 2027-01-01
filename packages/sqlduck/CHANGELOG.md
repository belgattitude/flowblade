# @flowblade/sqlduck

## 0.65.1

### Patch Changes

- [#1720](https://github.com/belgattitude/flowblade/pull/1720) [`7f60ffd`](https://github.com/belgattitude/flowblade/commit/7f60ffd2dc44b97116b5f9603a8eb23e2ee59225) Thanks [@belgattitude](https://github.com/belgattitude)! - Update internal dependencies
- Updated dependencies [[`91981f0`](https://github.com/belgattitude/flowblade/commit/91981f0e3796464ca3103eecb8a7c30123d670ee), [`7f60ffd`](https://github.com/belgattitude/flowblade/commit/7f60ffd2dc44b97116b5f9603a8eb23e2ee59225)]:
  - @flowblade/core@0.23.0
  - @flowblade/source-duckdb@0.49.0

## 0.65.0

### Minor Changes

- [#1710](https://github.com/belgattitude/flowblade/pull/1710) [`259f990`](https://github.com/belgattitude/flowblade/commit/259f9905db3621c3691e61003dedf02d58d6f017) Thanks [@belgattitude](https://github.com/belgattitude)! - `DuckSettingsManager` accepts a `DuckdbDatasource`, to use `withSessionSettings()` with a `DuckdbConnectionManager`
  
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

### Patch Changes

- [#1712](https://github.com/belgattitude/flowblade/pull/1712) [`cfb68dd`](https://github.com/belgattitude/flowblade/commit/cfb68ddfceb966c98f2ba6314d58bbf56f07000c) Thanks [@belgattitude](https://github.com/belgattitude)! - Update the `cross-query` skill: `DuckdbConnectionManager` is now imported from `@flowblade/source-duckdb/connection`
  
  Upgrade `@flowblade/source-duckdb` to `0.48.0` at the same time, if you also install it: with two versions of it, the locks and the transactions of a connection aren't shared
- Updated dependencies [[`cfb68dd`](https://github.com/belgattitude/flowblade/commit/cfb68ddfceb966c98f2ba6314d58bbf56f07000c), [`259f990`](https://github.com/belgattitude/flowblade/commit/259f9905db3621c3691e61003dedf02d58d6f017)]:
  - @flowblade/source-duckdb@0.48.0

## 0.64.1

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

- [#1708](https://github.com/belgattitude/flowblade/pull/1708) [`ccf19b0`](https://github.com/belgattitude/flowblade/commit/ccf19b08e2c1d67023f84ad29eaaf1b4466711aa) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix the DSN of a DuckDB database whose path contains an `=`, ie: `duckdb://filesystem/db?path=/data/dt=2026-01/a.db`
  
  The path was cut to `/data/dt`. Also, a malformed `%` in a DSN is now a validation error of `duckDsnZodSchema` and `duckDsnValibotSchema`, instead of a thrown `URIError`.
  
  Updates `@httpx/dsn-parser` to 1.14.0, `@httpx/assert` to 0.20.0 and `@httpx/plain-object` to 2.5.0.
  
  Sizes of this update, minified, with the dependencies except DuckDB and Kysely:
  
  | Import | Before | After | Change |
  | --- | --- | --- | --- |
  | Everything of `@flowblade/sqlduck` | 144,701 B | 144,290 B | -411 B |
  | Only `DuckDatabaseManager` | 128,482 B | 128,083 B | -399 B |
  | Everything of `@flowblade/sqlduck/cross-query` | 249,505 B | 248,803 B | -702 B |
  | Only `CrossQuery` | 247,005 B | 246,300 B | -705 B |
- Updated dependencies [[`94c147f`](https://github.com/belgattitude/flowblade/commit/94c147f57c6258f9832d06820255f91203630559), [`ccf19b0`](https://github.com/belgattitude/flowblade/commit/ccf19b08e2c1d67023f84ad29eaaf1b4466711aa), [`aa5f653`](https://github.com/belgattitude/flowblade/commit/aa5f653e0059bae257e5bec96ff8f6bcc431c53a), [`ccf19b0`](https://github.com/belgattitude/flowblade/commit/ccf19b08e2c1d67023f84ad29eaaf1b4466711aa), [`06e273a`](https://github.com/belgattitude/flowblade/commit/06e273ac0579dd0a5b5f8ca8c4ca4ba71481e67e)]:
  - @flowblade/core@0.22.0
  - @flowblade/sql-tag@0.9.0
  - @flowblade/source-duckdb@0.47.0

## 0.64.0

### Minor Changes

- [#1685](https://github.com/belgattitude/flowblade/pull/1685) [`ab8f800`](https://github.com/belgattitude/flowblade/commit/ab8f80011bdbf184d4913aac4bbea092520cfccc) Thanks [@belgattitude](https://github.com/belgattitude)! - Ship skills for coding agents (Claude Code, Cursor, Codex...) in the package: `load-tables`, `cross-query` and `export-results`. They explain when to use each feature, how to set it up, and the mistakes to avoid.
  
  With pnpm 12.11 or newer, run `pnpm approve` to link them. With another package manager, run `npx @tanstack/intent@latest install`. See [Use with coding agents](https://flowblade.pages.dev/docs/coding-agents).

### Patch Changes

- [#1698](https://github.com/belgattitude/flowblade/pull/1698) [`8414ac1`](https://github.com/belgattitude/flowblade/commit/8414ac14ea7763b90cc18f09c1d76101f9142c7c) Thanks [@belgattitude](https://github.com/belgattitude)! - Publish the `LICENSE` file (MIT) with the package. It was missing, the license itself doesn't change.
- Updated dependencies [[`8414ac1`](https://github.com/belgattitude/flowblade/commit/8414ac14ea7763b90cc18f09c1d76101f9142c7c)]:
  - @flowblade/sql-tag@0.8.2

## 0.63.3

### Patch Changes

- Updated dependencies [[`a0e5bac`](https://github.com/belgattitude/flowblade/commit/a0e5bac5964d83f5612d0a59fd6aedb789f6f80b), [`a0e5bac`](https://github.com/belgattitude/flowblade/commit/a0e5bac5964d83f5612d0a59fd6aedb789f6f80b)]:
  - @flowblade/core@0.21.0
  - @flowblade/source-duckdb@0.46.1

## 0.63.2

### Patch Changes

- Updated dependencies [[`68a6c1c`](https://github.com/belgattitude/flowblade/commit/68a6c1cb7634c5e82b717c5f44b2a26332a8c214)]:
  - @flowblade/core@0.20.0
  - @flowblade/source-duckdb@0.46.0

## 0.63.1

### Patch Changes

- Updated dependencies [[`568cd27`](https://github.com/belgattitude/flowblade/commit/568cd273891443efa1631267a3751d00ac5fa87c)]:
  - @flowblade/source-duckdb@0.45.0

## 0.63.0

### Minor Changes

- [#1674](https://github.com/belgattitude/flowblade/pull/1674) [`ed664ee`](https://github.com/belgattitude/flowblade/commit/ed664eefb70ecb0f4e3f47e2f71045936f63cc13) Thanks [@belgattitude](https://github.com/belgattitude)! - `CrossQuery` cleans its `storage: { directory }` after a crash
  
  - Before its first load, it deletes the files that a crash left, when they are older than a minute. Change it with `cleanOlderThan`, ie: on a network drive. `cleanScratchDirectory("/data/scratch")` does the same by hand.
  - On Windows, the files are deleted while DuckDB uses them, like on Linux and macOS: no data is left after a crash.
  - When the filesystem refuses to delete a file in use, `close()` tries again for up to 1.5 seconds.

## 0.62.0

### Minor Changes

- [#1670](https://github.com/belgattitude/flowblade/pull/1670) [`d4ffa1d`](https://github.com/belgattitude/flowblade/commit/d4ffa1d7c42405b8bd301411836e52bf2fb5ac6c) Thanks [@belgattitude](https://github.com/belgattitude)! - `CrossQuery` can load its sources in temporary databases on disk: `storage: { directory: "/data/scratch" }`
  
  Each table has its own database, removed with it: no file to clean up, and several processes can use the same directory. On Linux and macOS, no data is left on disk after a crash either, unless the filesystem refuses to delete a file in use.
  
  - **Breaking**: `storage: { file }` is removed, use `{ directory }` instead. See the upgrade guide.
  - The name of a cached table has its cache key, to recognize its query in the logs. The key is shorter, and the same with Node.js, Bun and Deno.
  - `await using cross = new CrossQuery(...)` closes it at the end of the block. Node.js 22 needs a compilation for this syntax: `close()` in a `finally` does the same.

## 0.61.0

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

- [#1667](https://github.com/belgattitude/flowblade/pull/1667) [`a5dcc4b`](https://github.com/belgattitude/flowblade/commit/a5dcc4bf6e963bca0be69f82175d85262e0b2ebd) Thanks [@belgattitude](https://github.com/belgattitude)! - feat(sqlduck): export a query to a DuckDB table with `QueryExporter.toTable()` ([#1665](https://github.com/belgattitude/flowblade/issues/1665))
  
  ```typescript
  const exported = await exporter.toTable({
    source: statement, // a CrossQuery statement, a Kysely query, or `sql`
    table: new Table({ name: "totals", database: "reporting" }), // an attached database, optional
    mode: "createOrReplace", // create (default), createIfNotExists or append
  });
  ```
  
  The rows never go through JavaScript, and a failed or aborted export writes nothing.

- [#1662](https://github.com/belgattitude/flowblade/pull/1662) [`62f8846`](https://github.com/belgattitude/flowblade/commit/62f88464b364ac39d0dc09a3fdaf337a0325a2c5) Thanks [@belgattitude](https://github.com/belgattitude)! - The `idleTimeoutMs` of `DuckdbDatasource` and `DuckdbConnectionManager` is now 10 minutes by default, instead of 2 hours
  
  It never stops a running query. A load whose source sends no row for this time fails: raise `idleTimeoutMs` if your source queries are longer.

### Patch Changes

- [#1660](https://github.com/belgattitude/flowblade/pull/1660) [`687b7e5`](https://github.com/belgattitude/flowblade/commit/687b7e536001377004dff11dbb01d70907021d9d) Thanks [@belgattitude](https://github.com/belgattitude)! - fix(sqlduck): no warning when DuckDB refuses a checkpoint because another connection is writing
  
  It happens with several connections, ie: a `CrossQuery` with a `DuckdbConnectionManager` and `storage: { file }`. The rows are loaded, the refusal is now logged at the `debug` level. The other failures of a checkpoint still log a warning.
- Updated dependencies [[`62f8846`](https://github.com/belgattitude/flowblade/commit/62f88464b364ac39d0dc09a3fdaf337a0325a2c5), [`62f8846`](https://github.com/belgattitude/flowblade/commit/62f88464b364ac39d0dc09a3fdaf337a0325a2c5), [`62f8846`](https://github.com/belgattitude/flowblade/commit/62f88464b364ac39d0dc09a3fdaf337a0325a2c5), [`7cbf8d6`](https://github.com/belgattitude/flowblade/commit/7cbf8d6adfb98aea0d15fbfcd6b985101398ef93)]:
  - @flowblade/core@0.19.0
  - @flowblade/source-duckdb@0.44.0

## 0.60.0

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

- [#1652](https://github.com/belgattitude/flowblade/pull/1652) [`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8) Thanks [@belgattitude](https://github.com/belgattitude)! - feat(sqlduck): `createDuckKyselyQueryBuilder`, exported by `@flowblade/sqlduck/kysely`
  
  It replaces `createDuckKysekyQueryBuilder`, whose name has a typo. The previous name still works, but is deprecated.
  
  The guides of the package are now on the [documentation website](https://flowblade.pages.dev/docs/sqlduck).

### Patch Changes

- Updated dependencies [[`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8), [`31272b9`](https://github.com/belgattitude/flowblade/commit/31272b9f9b45cc9b0fafa3315eb155072aa99c21), [`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8)]:
  - @flowblade/core@0.18.0
  - @flowblade/source-duckdb@0.43.0
  - @flowblade/sql-tag@0.8.1

## 0.59.0

### Minor Changes

- [#1642](https://github.com/belgattitude/flowblade/pull/1642) [`df074db`](https://github.com/belgattitude/flowblade/commit/df074dbd77e5b4747888fa8c45bc6efddf41369f) Thanks [@belgattitude](https://github.com/belgattitude)! - fix(sqlduck): the reserved keywords are refused whatever their case, and match DuckDB 2.0.1
  
  - A `database` or a `schema` named like a reserved keyword in lower case (`order`) is refused with a clear message, in `CrossQuery` and the `source` of `QueryExporter`. It was accepted, then failed with a parser error of DuckDB.
  - The source aliases of `CrossQuery` can be reserved keywords, whatever their case: `{ ORDER: ... }` was refused, while `{ order: ... }` worked. Same for the `prefix` of `createRandomTable()`.
  - `duckReservedKeywords` has 24 more keywords (`SHOW`, `FULL`, `PIVOT`...), and 15 less that work without quotes (`ROW`, `CURRENT_DATE`...). The identifiers validated with `@flowblade/sqlduck/zod` and `@flowblade/sqlduck/valibot` follow it, see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/sqlduck/UPGRADE.md#unreleased).

### Patch Changes

- Updated dependencies [[`d1162c9`](https://github.com/belgattitude/flowblade/commit/d1162c9e3c30405a6aa843d53c8a4c8747a69982), [`d1162c9`](https://github.com/belgattitude/flowblade/commit/d1162c9e3c30405a6aa843d53c8a4c8747a69982)]:
  - @flowblade/core@0.17.0
  - @flowblade/source-duckdb@0.42.0

## 0.58.1

### Patch Changes

- Updated dependencies [[`c14adc2`](https://github.com/belgattitude/flowblade/commit/c14adc2fc07249e3e8f68939c34358c4f6ad753f)]:
  - @flowblade/source-duckdb@0.41.0

## 0.58.0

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

- [#1631](https://github.com/belgattitude/flowblade/pull/1631) [`81540c9`](https://github.com/belgattitude/flowblade/commit/81540c9e56bb50c49fef30eb6835eeeb4268ab4d) Thanks [@belgattitude](https://github.com/belgattitude)! - feat(sqlduck): release the resources of slow, stalled or unread streams and exports
  
  - `CrossQuery.stream()`: when the consumer takes more than `idleTimeoutMs` between two reads (**60 seconds by default**), the stream is closed, its temporary tables are dropped and the next read throws a `QErrors.Aborted`. An abort (`signal`, `timeout`, `close()`) now also releases a stream that isn't being read. Raise `idleTimeoutMs` if processing a row can take longer, `Infinity` disables it. In a transaction, a stream ended this way prevents the commit, like any failed query.
  - `QueryExporter.toResponse()`: `maxStreamTimeMs`, the maximum time to read the whole response (**30 minutes by default**), for the clients reading very slowly without stopping.
  - `QueryExporter`: the `directory` of the temporary files of `toResponse()` can be set in the constructor, `defaultOptions: { toResponse: { directory } }`.
  - `idleTimeoutMs` and `maxStreamTimeMs` can be set once in the constructors: `new CrossQuery({ defaultOptions: { stream } })` and `new QueryExporter({ defaultOptions: { toResponse } })`.
  - `QueryExporter`: `timeout` option for the export query, its `source` included. It replaces the default timeouts of the datasources of the `source`.

### Patch Changes

- Updated dependencies [[`c441869`](https://github.com/belgattitude/flowblade/commit/c44186991ef16d10478218a2543f880bdeebc17a), [`c441869`](https://github.com/belgattitude/flowblade/commit/c44186991ef16d10478218a2543f880bdeebc17a), [`c441869`](https://github.com/belgattitude/flowblade/commit/c44186991ef16d10478218a2543f880bdeebc17a), [`7ec166b`](https://github.com/belgattitude/flowblade/commit/7ec166b4ca91d9ebbebb0b930d3493781fcdb39b)]:
  - @flowblade/core@0.16.0
  - @flowblade/source-duckdb@0.40.0

## 0.57.1

### Patch Changes

- Updated dependencies [[`8170e97`](https://github.com/belgattitude/flowblade/commit/8170e9763ca01c937e5990091b902fda6a02a9ad)]:
  - @flowblade/sql-tag@0.8.0
  - @flowblade/source-duckdb@0.39.2

## 0.57.0

### Minor Changes

- [#1620](https://github.com/belgattitude/flowblade/pull/1620) [`7540add`](https://github.com/belgattitude/flowblade/commit/7540add9fb771d1ab9a44632f840eaf7c783a173) Thanks [@belgattitude](https://github.com/belgattitude)! - feat(sqlduck): `databricksSource`, Databricks queries as `CrossQuery` sources
  
  Join a query of a `DatabricksDatasource` with the other databases, in DuckDB. The cache, `dedupeConcurrentLoads`, aborts and exports work like with `kyselySource`.
  
  ```typescript
  import { databricksSource } from "@flowblade/sqlduck/cross-query";
  
  const sales = databricksSource(dsDatabricks, {
    query: sql<{ user_id: number; total: number }>`
      SELECT user_id, sum(amount) AS total FROM main.shop.sales GROUP BY user_id`,
    schema: z.strictObject({ user_id: z.int32(), total: z.float64() }),
  });
  ```

- [#1618](https://github.com/belgattitude/flowblade/pull/1618) [`412bec1`](https://github.com/belgattitude/flowblade/commit/412bec158dac972fc2100756b85fc4ebf4b41624) Thanks [@belgattitude](https://github.com/belgattitude)! - feat(sqlduck): `dedupeConcurrentLoads` option of `CrossQuery`
  
  Identical source queries run only once when several calls need them at the same time (same datasource instance, SQL, parameters and schema). The other calls wait for the load and use its table, reported with `origin: "deduped"` in the meta. Nothing is kept afterwards, and it's off by default.
  
  ```typescript
  const cross = new CrossQuery({ duckdb, dedupeConcurrentLoads: true });
  
  // the source queries run once
  await Promise.all([cross.query(statement), cross.query(statement)]);
  ```

### Patch Changes

- [#1622](https://github.com/belgattitude/flowblade/pull/1622) [`73959bf`](https://github.com/belgattitude/flowblade/commit/73959bfc21a44691b2432f9d9453b6c1c6fa4c7a) Thanks [@belgattitude](https://github.com/belgattitude)! - fix(sqlduck): a `CrossQuery` call no longer gets the error of the invalid schema of another one
  
  With `dedupeConcurrentLoads` or `cache`, a source with a schema that can't create a table (ie: a `z.date()` marked as `VARIANT`) could share its failed load with a valid source running the same query at the same time.
- Updated dependencies [[`412bec1`](https://github.com/belgattitude/flowblade/commit/412bec158dac972fc2100756b85fc4ebf4b41624)]:
  - @flowblade/core@0.15.0
  - @flowblade/source-duckdb@0.39.1

## 0.56.0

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
  - @flowblade/source-duckdb@0.39.0

## 0.55.0

### Minor Changes

- [#1609](https://github.com/belgattitude/flowblade/pull/1609) [`63c0940`](https://github.com/belgattitude/flowblade/commit/63c0940d9c9626419f01ed40f91948202c71f985) Thanks [@belgattitude](https://github.com/belgattitude)! - perf(sqlduck): `NativeChunkAppenderStrategy` writes STRUCT columns natively
  
  STRUCT columns, nested structs and lists of structs included, are written in the native DuckDB vectors: each field goes to its child vector through the writer of its type. On a nested structs schema (a customer struct with address and geo structs, a list of order line structs) the load is 1.5x faster than `ChunkAppenderStrategy` on Node.js and 1.8x on Bun, it was about as fast before.
  
  Every type a Zod schema maps to now has a native writer, so no column of a Zod loaded table falls back to node-api any more:
  
  - `DECIMAL` of every width: 1-4 (int16), 5-9 (int32) and 19-38 (int128), next to 10-18 (int64). Numbers are scaled with the same rounding and range checks as `createDecimalConverter`.
  - `HUGEINT` and `UHUGEINT`: safe integers are written without a BigInt, other values go through `toBigInt`.
  - `VARIANT`: encoded by node-api's own variant vector for that vector only, so a struct or list holding a VARIANT stays native for its other fields.
  
  The full supported schema (which has `HUGEINT` and `DECIMAL(38,10)` columns) loads about 6% faster with the native strategy. The other DuckDB types (ie: `TIME`, `BLOB`, `MAP`), only reachable from a session opened directly with them, are still written by node-api.
  
  The struct writer accepts plain objects and `DuckDBStructValue`s, ignores extra keys and inherited properties, and rejects other values with the `createStructConverter` error. Struct objects and `DuckDBStructValue`s reused between rows are copied when the row is read, like Dates and arrays, with every strategy.
  
  Also fixed: `DuckValueConverter.toList` (lists of strings, numbers, booleans and bigints) now copies the array, so a producer reusing it between rows no longer changes rows already read with `ChunkAppenderStrategy`, `RowAppenderStrategy` and `PreparedInsertStrategy`. It also accepts a `DuckDBListValue`, whose items are copied too.
  
  A `DuckDBDecimalValue` given to the native strategy must now have the scale of its DECIMAL column and fit in its width, an error is thrown otherwise. Its digits were stored as is: 1.234 became 123.4 in a `DECIMAL(4,1)` column. A bigint given for a DECIMAL column (its scaled value) must also fit in the width, with every strategy: it was stored without a check.
  
  The loader benchmark gets a nested structs profile.

## 0.54.0

### Minor Changes

- [#1606](https://github.com/belgattitude/flowblade/pull/1606) [`0871a43`](https://github.com/belgattitude/flowblade/commit/0871a43341c2e01173f16cb44cb5c9ab35c0e76b) Thanks [@belgattitude](https://github.com/belgattitude)! - `NativeChunkAppenderStrategy` is faster: its loads take about 20-25% less time on Node and 20-30% less on Bun in `bench/loader-strategies.bench.ts`, it is now ~2x faster than `ChunkAppenderStrategy` on simple columns and ~1.5x (Node) to 1.8x (Bun) on the full supported schema. The columns it writes natively now get the values of the rows as is, and the writer converts them itself: ISO strings, Dates, safe integers and dashed uuids are written without a BigInt or a DuckDB value per item (TIMESTAMP, TIMESTAMP_MS, DATE, BIGINT, UBIGINT, DECIMAL widths 10-18, UUID, ENUM and lists of them). Any other input goes through the same converter as before, so the accepted values and the errors don't change. Dates and arrays are copied when the row is read, so a producer reusing them between rows is safe, and a direct session still accepts the converted DuckDB values.
  
  `LoadStrategy` gets an optional `getRawValueColumns(columnTypes)`: the columns it flags are passed to the strategy as is (only their Dates and arrays are copied), instead of being converted by the loader.
  
  A column named like an `Object.prototype` member (ie: `toString`, `constructor`) no longer gets the inherited function as its converter.
  
  A `DuckDBListValue` given as the value of a list column whose items need a conversion (ie: `TIMESTAMP[]`, `UUID[]`) is now converted item by item, it was written as `[NULL]`.

## 0.53.0

### Minor Changes

- [#1602](https://github.com/belgattitude/flowblade/pull/1602) [`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869) Thanks [@belgattitude](https://github.com/belgattitude)! - Raise the minimum supported Node.js version to 22.23 (`engines.node` is now `>=22.23.0`, it was `>=22.18.0`). Node 24 and 26 are unaffected. No API change.

- [#1605](https://github.com/belgattitude/flowblade/pull/1605) [`60972a4`](https://github.com/belgattitude/flowblade/commit/60972a4a7b86ac6b81766fe925522291ed948fd4) Thanks [@belgattitude](https://github.com/belgattitude)! - Nested objects in a Zod schema are now mapped to DuckDB `STRUCT` columns (they used to throw): `z.strictObject({ address: z.strictObject({ street: z.string() }) })` creates `address STRUCT("street" VARCHAR)`. Objects can be nested and put in arrays (`STRUCT(...)[]`), and fields are inferred like columns. Named objects (`.meta({ id })`) are resolved, recursive ones throw. Loading works with every strategy.
  
  An object that accepts extra keys (`.catchall(...)`, `z.looseObject(...)`), an object without fields and `z.record(...)` throw, as a `STRUCT` has a fixed set of fields.
  
  Array items now honor their own `.meta({ duckdbType })`: `z.array(z.number().meta({ duckdbType: "DOUBLE" }))` creates a `DOUBLE[]` column (it used to be inferred as `BIGINT[]`), and `z.array(zodCodecs.variant)` a `VARIANT[]` column.
  
  The loader row type recurses into nested objects and arrays, so a struct field using a codec accepts its input type (ie: a `bigint` for `zodCodecs.bigintToString`), and `ensureZodTableSchema` accepts row types with nested objects.

- [#1604](https://github.com/belgattitude/flowblade/pull/1604) [`d99769e`](https://github.com/belgattitude/flowblade/commit/d99769e1919bb7aa93b503f0650ff88dea54157b) Thanks [@belgattitude](https://github.com/belgattitude)! - Update `@duckdb/node-api` to `2.0.1-r.2` (the peer range is now `^2.0.1-r.2`).
  
  `@flowblade/sqlduck` can now load VARIANT columns, with every load strategy: use `zodCodecs.variant` (or `.meta({ duckdbType: "VARIANT" })`) in the Zod schema. Values can be a boolean, finite number, bigint or string (the type is inferred: integral numbers outside the int64 range are stored as `DOUBLE`, bigints outside the HUGEINT range as `BIGNUM`), or a `DuckDBVariantValue` built with `variantValue(value, type)`. A bare `Date`, array or object is rejected as its DuckDB type is ambiguous, and so is `variantValue(null)` (use `null`). The row type of a `zodCodecs.variant` field is `VariantInput`. `DuckValueConverter.toVariant` is added.

### Patch Changes

- Updated dependencies [[`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869), [`d99769e`](https://github.com/belgattitude/flowblade/commit/d99769e1919bb7aa93b503f0650ff88dea54157b)]:
  - @flowblade/core@0.14.0
  - @flowblade/sql-tag@0.6.0
  - @flowblade/source-duckdb@0.38.0

## 0.52.2

### Patch Changes

- Updated dependencies [[`f203cc5`](https://github.com/belgattitude/flowblade/commit/f203cc529dc5569d259df6e120c5dc89ce4f069d)]:
  - @flowblade/core@0.13.0
  - @flowblade/source-duckdb@0.37.0

## 0.52.1

### Patch Changes

- [#1595](https://github.com/belgattitude/flowblade/pull/1595) [`02d7caf`](https://github.com/belgattitude/flowblade/commit/02d7cafd65baf1d658621d43f1cd18b8d21e29bf) Thanks [@belgattitude](https://github.com/belgattitude)! - Update the `@httpx/*` dependencies (peer ranges raised to the latest patch versions).
- Updated dependencies [[`02d7caf`](https://github.com/belgattitude/flowblade/commit/02d7cafd65baf1d658621d43f1cd18b8d21e29bf)]:
  - @flowblade/core@0.12.1

## 0.52.0

### Minor Changes

- [#1583](https://github.com/belgattitude/flowblade/pull/1583) [`a080543`](https://github.com/belgattitude/flowblade/commit/a080543ace7f00869a0f009acff0993ca6dd4005) Thanks [@belgattitude](https://github.com/belgattitude)! - Faster VARCHAR column writing in `NativeChunkAppenderStrategy`, without one native call per string: strings of up to 12 UTF-8 bytes (ASCII and 2 bytes characters) are written inline in the DuckDB vector, and the others (ean13 barcodes, uuids, long text) point in one heap string assigned once per chunk. About 4-10x faster on columns of short strings and 2-4x on long ones. Falls back to a native call per string for strings that aren't well formed UTF-16. New option `fastStrings` (default `true`) to disable it.

### Patch Changes

- [#1579](https://github.com/belgattitude/flowblade/pull/1579) [`4f03e26`](https://github.com/belgattitude/flowblade/commit/4f03e267ea965264eefbd29a3c4a86a290efde73) Thanks [@belgattitude](https://github.com/belgattitude)! - Add TypeScript variance annotations (`in` / `out`) to generic types (`QResult`, transaction interfaces, `KyselyDatasource`, cross-query types). No runtime change.

- [#1580](https://github.com/belgattitude/flowblade/pull/1580) [`774f774`](https://github.com/belgattitude/flowblade/commit/774f774691bc140213ced86b8d27a5ffc3b0edaa) Thanks [@belgattitude](https://github.com/belgattitude)! - Faster UUID column writing in `NativeChunkAppenderStrategy` (about 40% on the UUID writer, 7% on a mixed 10-column chunk with bun): the int128 range check compares against constants instead of allocating BigInts.

- [#1589](https://github.com/belgattitude/flowblade/pull/1589) [`4ecdf83`](https://github.com/belgattitude/flowblade/commit/4ecdf8391ce91ca2720b4fe57acb320be5835e50) Thanks [@belgattitude](https://github.com/belgattitude)! - Internal cleanup, no API change: the appender strategies (`ChunkAppenderStrategy`, `NativeChunkAppenderStrategy`, `RowAppenderStrategy`) share their option validation and appender session, `DuckTableLoader` progress reporting and `CrossQuery` materialization are split into smaller units, duplicated helpers of the materialization cache are merged, and the unused `rowsToColumns` helper is removed. Computing the key of a cached `CrossQuery` source is about 6x faster, the JSON Schema of a source schema is now converted once per schema instance.
- Updated dependencies [[`4f03e26`](https://github.com/belgattitude/flowblade/commit/4f03e267ea965264eefbd29a3c4a86a290efde73), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03)]:
  - @flowblade/core@0.12.0
  - @flowblade/source-duckdb@0.36.3

## 0.51.0

### Minor Changes

- [#1547](https://github.com/belgattitude/flowblade/pull/1547) [`36cda40`](https://github.com/belgattitude/flowblade/commit/36cda40d8dbcc4f23e6a51ac5b4c89debd4231a9) Thanks [@belgattitude](https://github.com/belgattitude)! - Add `@flowblade/sqlduck/cross-query` (experimental): query data of **several databases together** with DuckDB. `CrossQuery` streams the queries of your datasources (postgres, mssql...) into temporary DuckDB tables, in memory or in a DuckDB file, runs one DuckDB query on them, then drops the tables whatever the outcome. See the [cross-query guide](https://github.com/belgattitude/flowblade/blob/main/packages/sqlduck/docs/cross-query.md).
  
  Like Kysely, it separates **building** a query from **running** it. `CrossQuery` implements the `DatasourceInterface` of `@flowblade/core` (`query`, `queryOrThrow`, `queryOne`, `queryOneOrThrow`, `stream`, `getConnection`), its `queryBuilder` builds immutable **statements** and the `QueryExporter` exports them.
  
  ```typescript
  import { sql } from "@flowblade/sql-tag";
  import { CrossQuery, kyselySource } from "@flowblade/sqlduck/cross-query";
  import * as z from "zod";
  
  // dsPg and dsMssql are KyselyDatasource, dsDuck is a DuckdbDatasource
  const cross = new CrossQuery({
    duckdb: dsDuck,
    cache: { ttl: "5m", pruneInterval: "1m" }, // pruneInterval is optional, unset by default
  });
  
  // 1. Build: no I/O, a repository can return it
  const users = kyselySource(dsPg, {
    query: (qb) => qb.selectFrom("user").select(["id", "name"]),
    schema: z.strictObject({ id: z.int32(), name: z.string() }),
  });
  const orders = kyselySource(dsMssql, {
    query: (qb) => qb.selectFrom("order").select(["user_id", "total"]),
    schema: z.strictObject({ user_id: z.int32(), total: z.int32() }),
  });
  
  const salesByUser = cross.queryBuilder.with({ users, orders }).sql(
    ({ ref }) => sql<{ name: string; total: number }>`
        SELECT u.name, CAST(sum(o.total) AS INTEGER) AS total
        FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
        GROUP BY 1`
  );
  
  // 2. Run
  const result = await cross.query(salesByUser, { signal });
  
  if (result.error) {
    // "QUERY_FAILED", or "ABORTED" (cause: the abort reason); tables already dropped
  } else {
    result.data; // { name: string; total: number }[]
    result.meta.getSpansByType("materialization"); // one span per source
  }
  ```
  
  - **Statements** (`cross.queryBuilder.with(sources).sql(build)`) are immutable. `.cache({ ttl })` returns a copy with a `ttl` for its runs and `compile()` returns the compiled source queries (SQL, parameters, cache keys). A statement can only be run by the `CrossQuery` that built it.
  - **`.kysely()`** is an alternative to `.sql()` for building the final DuckDB query with Kysely's typed builder; source queries still run on their own datasources. The callback runs when the statement executes, after materialization. Its `db` only compiles with Kysely's Postgres dialect, DuckDB runs the generated SQL, and source aliases are replaced with generated table names. The optional `kysely` peer dependency is loaded only when a `.kysely()` statement executes. Inside the callback use Kysely's `sql` tag; `@flowblade/sql-tag` is for `.sql()`. An unknown table or column is a compile error, and a table/subquery alias or CTE named like a source is refused. Avoid inlined SQL literals containing placeholder-looking text such as `$1`, which can be mistaken for a parameter.
  
    ```typescript
    const salesByUser = cross.queryBuilder
      .with({ users, orders })
      .kysely(({ db }) =>
        db
          .selectFrom("users as u")
          .innerJoin("orders as o", "o.user_id", "u.id")
          .select((eb) => [
            "u.name",
            eb.cast<number>(eb.fn.sum("o.total"), "integer").as("total"),
          ])
          .groupBy("u.name")
      );
    ```
  
  - **`cache.memory.compress`**: Cached tables kept in memory are uncompressed: `cache: { memory: { compress: true } }` on the `CrossQuery` checkpoints the database after each load of a cached source, which compresses its table. It is opt-in and costs about 30 ms plus 25 ms per million rows on each load (5 to 8% of the load for large tables) for a table about 2x smaller (10x on repetitive data, little on random values). Sources without `cache` and file or attached storage are unaffected.
  
  - **Datasource methods** take a statement and the standard options (`name`, `signal`): `query()` never throws (`QUERY_FAILED`, `ABORTED`), `queryOrThrow()`, `queryOne()` and `queryOneOrThrow()` behave like the other datasources (error factories, `defaultOptions`), `stream()` throws while iterating.
  
    ```typescript
    const { data } = await cross.queryOrThrow(salesByUser);
    const top = await cross.queryOne(salesByUser);
    for await (const row of cross.stream(salesByUser, { signal })) {
      console.log(row);
    }
    ```
  
  - **`withTables({ sources, signal }, async ({ dsDuck, ref, tables }) => ...)`** is the escape hatch when a single statement isn't enough (several DuckDB queries on the same tables, your own result). It throws like `stream()`.
  
  - **`kyselySource(datasource, { query, schema })`** binds a query to the datasource running it: the query is built from the `queryBuilder` of that datasource, so a query can't be built for one database and run on another. Rows are typed from the query and checked against the zod schema.
  - **Storage**: `"memory"` (default), `{ file }` (attached on first use, detached by `close()`, the file is kept) or `{ database, schema? }` (an already attached database).
  
    ```typescript
    const cross = new CrossQuery({
      duckdb: dsDuck,
      storage: { file: "/data/scratch.duckdb" },
    });
    try {
      await cross.query(statement);
    } finally {
      await cross.close();
    }
    ```
  
  - **`close()`** closes immediately by default: the calls in progress are aborted and their tables dropped, the cached tables are dropped and an attached file is detached. `close({ graceful: true })` lets the calls in progress finish first (2 seconds, or `graceful: { timeout: "10s" }`), the ones still running after that are aborted. New calls are rejected while closing.
  
  - **`strategy`** accepts any `LoadStrategy` (default `new ChunkAppenderStrategy()`), **`concurrency`** loads several sources at the same time (default `1`).
  
    ```typescript
    new CrossQuery({
      duckdb: dsDuck,
      strategy: new NativeChunkAppenderStrategy(),
      concurrency: 2,
    });
    ```
  
  - **Exports**: give a statement as `source` to the `QueryExporter` (`toFile()`, `toObjectStorage()`, `toResponse()`: CSV, Parquet, Excel). The rows never go through JavaScript, the exporter throws (`QErrors.QueryFailed`, `QErrors.Aborted`) and the tables are dropped in all cases. The same statement can be consumed by `query()` in one handler and exported in another.
  
    ```typescript
    import { QueryExporter } from "@flowblade/sqlduck/export";
  
    const exporter = new QueryExporter({ datasource: dsDuck });
  
    await exporter.toFile({
      source: salesByUser,
      format: { type: "parquet" },
      file: "/data/exports/totals.parquet",
    });
  
    // As a download response
    return await exporter.toResponse({
      source: salesByUser,
      format: { type: "csv", header: true },
      filename: "sales.csv",
      signal: request.signal,
    });
    ```
  
  - **Aborts** (`signal`) stop the source streams and the loads, and are reported as `ABORTED` with the abort reason as `cause`.
  
  - **`cache`** on a source keeps its materialized table between calls, until the `ttl` is over or it is invalidated by `tags` or `namespace`. Concurrent calls share a single load, a table in use is never dropped, a failed load is not cached, and invalidating (or closing) while a source is loading doesn't keep what that load read. The `namespace` is required: it identifies the database the datasource reads from, and is part of the cache key (with the compiled query, its parameters and the schema). Each source has its own `ttl` and `tags`. The `ttl` comes from the statement (`.cache({ ttl })`: older tables are loaded again, and what the statement loads expires after it), else from the source, else from the `CrossQuery` (`cache: { ttl }`, so the sources only need a `namespace`). The cache lives in the process and has no size limit. The optional `cache.pruneInterval` periodically removes expired tables; it is unset by default and doesn't change the `ttl` freshness rule. A table in use is retained until its call finishes.
  
    ```typescript
    const users = kyselySource(dsPg, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
      cache: { namespace: "pg-main", ttl: "10m", tags: ["users"] },
    });
  
    const statement = cross.queryBuilder.with({ users }).sql(/* ... */);
  
    await cross.query(statement); // loads
    await cross.query(statement); // served from the cache
  
    cross.cache.invalidate({ tags: ["users"] });
    cross.cache.prune(); // drop the expired tables now
    // Or set cache.pruneInterval on CrossQuery for periodic pruning.
    cross.cache.entries(); // list the cached tables: tableName, sourceDatabase, tags, loadedAt, loadTimeMs, expiresAt...
  
    // A statement can override the 5m CrossQuery default.
    const fresher = statement.cache({ ttl: "30s" });
    ```
  
  - **`getOrCreateCrossQuery(key, params)`** returns the `CrossQuery` saved in `globalThis` under `key`, or creates and saves it. It keeps one instance (and one cache) when a framework evaluates the module more than once (dev hot reloads, routes bundled separately). `deleteCrossQuery(key)` forgets it. An optional `onCreate(key, params)` option is called once, when the instance is created, and a warning is logged when a later call passes another `duckdb` than the one the instance keeps.
  
    ```typescript
    export const cross = getOrCreateCrossQuery("main", { duckdb: dsDuck });
    ```
  
  - **Every step is in the meta and the logs**, also when a call fails: `cross-query:attach` (file storage, first call), one `materialization` span per source with its `alias`, `sourceDatabase` (`kysely/pg`, `kysely/mssql`... detected from the datasource, or set with `kyselySource({ sourceDatabase })`) and `origin` (`loaded`, `cache-miss`, `cache-hit`, `cache-shared`), the `sql` span of the DuckDB query and `cross-query:cleanup` (tables dropped). The source queries are named after their alias in the datasource logs.

- [#1547](https://github.com/belgattitude/flowblade/pull/1547) [`36cda40`](https://github.com/belgattitude/flowblade/commit/36cda40d8dbcc4f23e6a51ac5b4c89debd4231a9) Thanks [@belgattitude](https://github.com/belgattitude)! - `DuckTableLoader` can compress in-memory tables: a loaded in-memory table is kept uncompressed until a checkpoint. It is opt-in (the default is unchanged: file databases are checkpointed, in-memory ones are not), with `checkpoint: { onComplete: true }` on a load or `defaultCheckpoint` on the loader for every load. It costs about 30 ms plus 25 ms per million rows and gives a 2x smaller table on mixed data (10x on repetitive data), see the loader guide.
  
  ```typescript
  const loader = new DuckTableLoader({
    conn,
    defaultCheckpoint: { onComplete: true },
  });
  ```

- [#1547](https://github.com/belgattitude/flowblade/pull/1547) [`36cda40`](https://github.com/belgattitude/flowblade/commit/36cda40d8dbcc4f23e6a51ac5b4c89debd4231a9) Thanks [@belgattitude](https://github.com/belgattitude)! - `withMaterializedKyselyQuery` and `QueryExporter` accept any load `strategy` for the temporary table of a Kysely source, and use the default `ChunkAppenderStrategy` options.
  
  ```typescript
  import { NativeChunkAppenderStrategy } from "@flowblade/sqlduck/loader";
  
  // QueryExporter: Kysely source
  await exporter.toFile({
    source: new KyselyQueryWithZodSchema({ query, schema }),
    format: { type: "parquet" },
    file: "/data/exports/users.parquet",
    materialization: {
      database: "scratch",
      // Any LoadStrategy, the query is streamed with its chunkSize
      strategy: new NativeChunkAppenderStrategy(),
    },
  });
  
  // withMaterializedKyselyQuery
  await withMaterializedKyselyQuery({
    duckConn,
    table,
    strategy: new NativeChunkAppenderStrategy(),
    query: ({ dsDuck, table }) =>
      dsDuck.query(sql`SELECT * FROM ${sql.raw(table.getFullName())}`),
  });
  ```
  
  **Behavior change**: without `strategy`, the materialization used a `ChunkAppenderStrategy` of 1024 rows per chunk (flush every 102,400 rows). It is now `new ChunkAppenderStrategy()`: 2048 rows per chunk, flushed every 204,800 rows. Nothing to do, unless you relied on the chunk size of the Kysely stream: pass `strategy: new ChunkAppenderStrategy({ chunkSize: 1024, flushEveryRows: 102_400 })` to keep the previous behavior.

### Patch Changes

- [#1547](https://github.com/belgattitude/flowblade/pull/1547) [`36cda40`](https://github.com/belgattitude/flowblade/commit/36cda40d8dbcc4f23e6a51ac5b4c89debd4231a9) Thanks [@belgattitude](https://github.com/belgattitude)! - Deprecate `withMaterializedKyselyQuery` in favor of `CrossQuery` (`@flowblade/sqlduck/cross-query`), which supports several sources, any flowblade datasource, file storage, a streaming variant, and reports aborts as `ABORTED`. The function keeps working. Its default materialization changed, see the `strategy` changeset (2,048 rows per chunk and a flush every 204,800 rows when `strategy` is omitted, `strategy` keeps the previous 1,024 and 102,400).
  
  ```typescript
  // Before
  const result = await withMaterializedKyselyQuery({
    duckConn: conn,
    database: "scratch",
    table: new KyselyQueryWithZodSchema({
      query: db.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    }),
    query: ({ dsDuck, table }) =>
      dsDuck.query(sql`SELECT * FROM ${sql.raw(table.getFullName())}`),
  });
  
  // After
  const dsSource = new KyselyDatasource<DB>({ connection: db });
  const cross = new CrossQuery({
    duckdb: conn,
    storage: { database: "scratch" },
  });
  const statement = cross.queryBuilder
    .with({
      users: kyselySource(dsSource, {
        query: (qb) => qb.selectFrom("user").select(["id", "name"]),
        schema: z.strictObject({ id: z.int32(), name: z.string() }),
      }),
    })
    .sql(({ ref }) => sql`SELECT * FROM ${ref.users}`);
  const result = await cross.query(statement);
  ```
- Updated dependencies [[`36cda40`](https://github.com/belgattitude/flowblade/commit/36cda40d8dbcc4f23e6a51ac5b4c89debd4231a9), [`36cda40`](https://github.com/belgattitude/flowblade/commit/36cda40d8dbcc4f23e6a51ac5b4c89debd4231a9)]:
  - @flowblade/core@0.11.0
  - @flowblade/sql-tag@0.5.2
  - @flowblade/source-duckdb@0.36.2

## 0.50.1

### Patch Changes

- [#1545](https://github.com/belgattitude/flowblade/pull/1545) [`b1f9ac4`](https://github.com/belgattitude/flowblade/commit/b1f9ac4325b3e8cdc6e7b9b6c3ed3421b3dc395a) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to logtape to "@logtape/logtape": "^2.4.3"
- Updated dependencies [[`b1f9ac4`](https://github.com/belgattitude/flowblade/commit/b1f9ac4325b3e8cdc6e7b9b6c3ed3421b3dc395a)]:
  - @flowblade/source-duckdb@0.36.1

## 0.50.0

### Minor Changes

- [#1540](https://github.com/belgattitude/flowblade/pull/1540) [`bbf2831`](https://github.com/belgattitude/flowblade/commit/bbf2831d88093b8690d44f4ac3afe313e6a34993) Thanks [@belgattitude](https://github.com/belgattitude)! - Add an experimental `NativeChunkAppenderStrategy` (from `@flowblade/sqlduck/loader`): same as `ChunkAppenderStrategy`, but data chunks are written directly in the native DuckDB vectors (typed arrays and bulk copies) instead of node-api per item vectors, up to ~18% faster on a 1M rows load of simple columns (~4% on a wide schema with lists, enums and decimals). Columns of a type not handled (ie: HUGEINT, BIGNUM, DECIMAL widths other than 10-18), or every column when the bindings used by `@duckdb/node-api` can't be loaded, are written by node-api. An invalid value is reported with the name of its column (ie: `Column 'age' - number out of int32 range`). It relies on `@duckdb/node-bindings` internals, so it stays opt-in.

- [#1540](https://github.com/belgattitude/flowblade/pull/1540) [`bbf2831`](https://github.com/belgattitude/flowblade/commit/bbf2831d88093b8690d44f4ac3afe313e6a34993) Thanks [@belgattitude](https://github.com/belgattitude)! - **Breaking**: remove `SqlDuck` and its deprecated `toTable` method (its only method), along with the `SqlDuckParams`, `ToTableParams`, `OnChunkAppendedCb` and `OnChunkAppendedStats` types. Use `DuckTableLoader` from `@flowblade/sqlduck/loader`, see the migration table in `UPGRADE.md`.

### Patch Changes

- [#1540](https://github.com/belgattitude/flowblade/pull/1540) [`bbf2831`](https://github.com/belgattitude/flowblade/commit/bbf2831d88093b8690d44f4ac3afe313e6a34993) Thanks [@belgattitude](https://github.com/belgattitude)! - `PreparedInsertStrategy` is ~6x faster on simple columns (~2.6x on a 42 columns schema): chunks are now inserted with a single prepared `INSERT ... SELECT unnest(?)` statement binding one list per column, instead of a multi-row `INSERT ... VALUES` statement. The default `chunkSize` goes from 256 to 2048 (pass `chunkSize: 256` to keep the previous granularity of the rows kept when a statement fails). The behavior on primary key conflicts is unchanged.

## 0.49.0

### Minor Changes

- [#1538](https://github.com/belgattitude/flowblade/pull/1538) [`b423e18`](https://github.com/belgattitude/flowblade/commit/b423e18c10103fe38322813f184214adf7bc3c52) Thanks [@belgattitude](https://github.com/belgattitude)! - Support DuckDB 2.0.1 (`@duckdb/node-api` `2.0.1-r.1`).
  
  `@flowblade/sqlduck`:
  
  - The generated `DuckSessionSettings` and `DuckGlobalSettings` types now match DuckDB 2.0.1.
    - Added: `http_retry_quota_throttled`, `http_retry_throttled_wait_ms`, `logging_sink`, `parquet_can_have_nan` and `parquet_use_page_index`.
    - Removed: `delim_join_as_cte`, `error_on_division_by_zero`, `experimental_metadata_reuse`, `force_column_metadata_reuse`, `legacy_disable_null_type`, `logging_storage`, `regex_match_operator_semantics` and `table_function_identifier_conversion`.
  - Every setting with a machine-independent default now documents it with a JSDoc `@default` tag.

### Patch Changes

- Updated dependencies [[`b423e18`](https://github.com/belgattitude/flowblade/commit/b423e18c10103fe38322813f184214adf7bc3c52)]:
  - @flowblade/source-duckdb@0.36.0

## 0.48.0

### Minor Changes

- [#1534](https://github.com/belgattitude/flowblade/pull/1534) [`c3e1faa`](https://github.com/belgattitude/flowblade/commit/c3e1faa4415a2f524357802bc8a17ae74db99ded) Thanks [@belgattitude](https://github.com/belgattitude)! - Add `memoryLimit` and `threads` validators to `duckValidatorsZod` (`@flowblade/sqlduck/zod`) and `duckValidatorsValibot` (`@flowblade/sqlduck/valibot`). The schemas are also exported on their own (`duckMemoryLimitZodSchema`, `duckThreadsZodSchema`, `duckMemoryLimitValibotSchema`, `duckThreadsValibotSchema`).
  
  - `memoryLimit` accepts the formats DuckDB's `memory_limit` setting understands: a decimal number with a KB, MB, GB, TB (1000^i) or KiB, MiB, GiB, TiB (1024^i) unit, case-insensitive, optional space (e.g. `"512MB"`, `"2.7GB"`, `"4 GiB"`), or a percentage of system memory (e.g. `"80%"`).
  - `threads` accepts a positive integer string (e.g. `"4"`).
  
  The nextjs-app example now uses them for `DUCKDB_MEMORY_LIMIT` and `DUCKDB_THREADS`, so values like `"2.7GB"` no longer fail env validation.
  
  ```typescript
  import { duckValidatorsZod } from "@flowblade/sqlduck/zod";
  
  duckValidatorsZod.memoryLimit.parse("2.7GB"); // ok
  duckValidatorsZod.threads.parse("4"); // ok
  ```

## 0.47.0

### Minor Changes

- [#1528](https://github.com/belgattitude/flowblade/pull/1528) [`6457c7d`](https://github.com/belgattitude/flowblade/commit/6457c7d78493287f07eea0034c06e0417d10b92e) Thanks [@belgattitude](https://github.com/belgattitude)! - Add `duckdbCollate` to the zod meta and a strictly typed `duckMeta()` helper (`@flowblade/sqlduck/zod`) when creating a table from a zod schema.
  
  - `duckdbCollate` adds a `COLLATE` clause to a `VARCHAR` column: built-in (`NOCASE`, `NOACCENT`, `NFC`), combined (`NOCASE.NOACCENT`) and ICU (`fr`, `en_US`) collations. Any other column type (enum, uuid, number, array...) throws when the table is created.
  - `duckdbType`, `duckdbCollate` and `primaryKey` are now typed in `.meta()`: unsupported values are compile errors.
  - `duckMeta()` also rejects unknown keys (typos) and `duckdbCollate` on a non VARCHAR `duckdbType`. It returns its argument unchanged.
  
  ```typescript
  import { duckMeta } from "@flowblade/sqlduck/zod";
  import * as z from "zod";
  
  const schema = z.object({
    // PRIMARY KEY
    id: z.int32().meta(duckMeta({ primaryKey: true })),
  
    // name VARCHAR COLLATE NOCASE NOT NULL
    name: z.string().meta(duckMeta({ duckdbCollate: "NOCASE" })),
  
    // email VARCHAR COLLATE NOCASE.NOACCENT (nullable)
    email: z
      .string()
      .nullable()
      .meta(duckMeta({ duckdbCollate: "NOCASE.NOACCENT" })),
  
    // city VARCHAR COLLATE fr NOT NULL (ICU collation)
    city: z
      .string()
      .meta(duckMeta({ duckdbType: "VARCHAR", duckdbCollate: "fr" })),
  
    // price DECIMAL(10,2) NOT NULL
    price: z.number().meta(duckMeta({ duckdbType: "DECIMAL(10,2)" })),
  });
  
  // Compile errors:
  z.string().meta(duckMeta({ duckdbColate: "NOCASE" })); // unknown key (typo)
  z.string().meta(duckMeta({ duckdbType: "NOT_A_TYPE" })); // unsupported type
  z.string().meta(duckMeta({ duckdbCollate: "NO CASE" })); // invalid collation
  z.string().meta(duckMeta({ duckdbType: "UUID", duckdbCollate: "NOCASE" })); // only VARCHAR can be collated
  ```

## 0.46.0

### Minor Changes

- [#1526](https://github.com/belgattitude/flowblade/pull/1526) [`bc93805`](https://github.com/belgattitude/flowblade/commit/bc938057616261fb503b6b5b968ff23d5a325715) Thanks [@belgattitude](https://github.com/belgattitude)! - Add `QueryExporter` and `DuckSecretsManager` ([#1525](https://github.com/belgattitude/flowblade/pull/1525)).
  
  - `QueryExporter` (new `@flowblade/sqlduck/export` entry) exports a query to CSV, Parquet or Excel with DuckDB's `COPY`, rows never go through JavaScript. One method per persistence strategy:
    - `toFile()` writes a local file, renamed once complete (a failed export leaves no partial file and keeps an existing one untouched).
    - `toObjectStorage()` uploads to Azure Blob Storage, S3, GCS or R2 (`az://`, `abfss://`, `s3://`, `gs://`, `r2://`), DuckDB uses the secret whose scope matches the url.
    - `toResponse()` returns a web `Response` streaming a temporary file, removed when the body is fully read, cancelled, aborted or left unread for `idleTimeoutMs` (60s by default).
  - The exported query is a DuckDB query (`sql`) or a Kysely query of another database (`source`), materialized in a temporary DuckDB table for the export.
  - `mapQuery` rewrites the exported query and `selectColumns` picks, reorders and renames its columns, both run in DuckDB.
  - `DuckSecretsManager` manages the DuckDB secrets of object storage and http endpoints: `create`, `drop`, `list`, `which` and `withSecret` (a temporary secret for a callback). Secret values are bound as query parameters, they never appear in the logs or in the errors.
  - `DuckExtensionsManager`: add `load(name)`.

## 0.45.2

### Patch Changes

- Updated dependencies [[`c0f25c3`](https://github.com/belgattitude/flowblade/commit/c0f25c31bfdee8e95ff5bc567a2b6fcaa1512bbc), [`20a0c9b`](https://github.com/belgattitude/flowblade/commit/20a0c9b1b77ae1101109a87c441ce53ad7e36b82), [`c0f25c3`](https://github.com/belgattitude/flowblade/commit/c0f25c31bfdee8e95ff5bc567a2b6fcaa1512bbc), [`20a0c9b`](https://github.com/belgattitude/flowblade/commit/20a0c9b1b77ae1101109a87c441ce53ad7e36b82), [`20a0c9b`](https://github.com/belgattitude/flowblade/commit/20a0c9b1b77ae1101109a87c441ce53ad7e36b82)]:
  - @flowblade/core@0.10.0
  - @flowblade/source-duckdb@0.35.0

## 0.45.1

### Patch Changes

- [#1506](https://github.com/belgattitude/flowblade/pull/1506) [`a87fc98`](https://github.com/belgattitude/flowblade/commit/a87fc98aac78e75cbe2dff371b626cb6d1cd20ba) Thanks [@belgattitude](https://github.com/belgattitude)! - Update @httpx/plain-object and @httpx/dsn-parser internal deps to latest to reduce install size (esm only)
- Updated dependencies [[`a87fc98`](https://github.com/belgattitude/flowblade/commit/a87fc98aac78e75cbe2dff371b626cb6d1cd20ba)]:
  - @flowblade/core@0.9.1

## 0.45.0

### Minor Changes

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - BREAKING: drop DuckDB 1.x, the `@duckdb/node-api` peer dependency is now `^2.0.0-r.1` (was `^1.5.6-r.1 || ^2.0.0-r.1`). See the upgrade guides.

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - Share the DuckDB transaction lock with the code using the connection directly.
  
  - `@flowblade/source-duckdb`: add `withConnectionLock(connection, fn, { signal })`, a `DuckdbDatasource` transaction on the same connection doesn't begin while `fn` runs. Reentrant, and in a transaction callback `fn` runs in the transaction (an error then prevents the commit).
  - In a transaction callback, the queries of the other datasources on the same connection now run in the transaction (they waited forever before), beginning a transaction while the connection is held by the async context fails rather than waiting forever.
  - The queries of a transaction datasource kept after the end of its callback fail ("The transaction has ended"), rather than running outside of the transaction or in another one.
  - `@flowblade/sqlduck`: the loads (`toTable()`, `DuckTableLoader`), the managers queries, `DuckMemory` and the session settings take part in the transactions.

### Patch Changes

- [#1500](https://github.com/belgattitude/flowblade/pull/1500) [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db) Thanks [@belgattitude](https://github.com/belgattitude)! - Transaction fixes.
  
  - `@flowblade/core`: an aborted transaction no longer waits for `begin` (ie: a connection of an exhausted pool, a lock): it returns "ABORTED" at once, a transaction begun after the abort is rolled back and the callback never runs.
  - `@flowblade/source-kysely`: `tx.stream()` runs in the transaction even with a query built with `ds.queryBuilder` (it used the builder connection, outside the transaction).
  - `@flowblade/source-duckdb`: only the known DuckDB conflict messages are reported as "TRANSACTION_CONFLICT" (not a constraint violation on a key containing "conflict"), the connection lock is released even when closing a stream fails. Add `isInConnectionTransaction(conn)`.
  - `@flowblade/sqlduck`: the loads run in a `DuckdbDatasource` transaction callback skip their checkpoints (DuckDB can't checkpoint in a transaction, the transaction failed).
- Updated dependencies [[`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`a7def54`](https://github.com/belgattitude/flowblade/commit/a7def54ef0a4e635cc3382b7b1d60bc4512978c2), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`a7def54`](https://github.com/belgattitude/flowblade/commit/a7def54ef0a4e635cc3382b7b1d60bc4512978c2), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db), [`8e4fcc4`](https://github.com/belgattitude/flowblade/commit/8e4fcc4e7ccd6e2a4b820c7c35534e62d68408db)]:
  - @flowblade/source-duckdb@0.34.0
  - @flowblade/core@0.9.0

## 0.44.1

### Patch Changes

- Updated dependencies [[`6508565`](https://github.com/belgattitude/flowblade/commit/65085659d912b2183abf91aef2137bb5a8608775)]:
  - @flowblade/core@0.8.0
  - @flowblade/source-duckdb@0.33.1

## 0.44.0

### Minor Changes

- [#1472](https://github.com/belgattitude/flowblade/pull/1472) [`5bf110e`](https://github.com/belgattitude/flowblade/commit/5bf110efa3f187943fc4f4510200748a29fd12ed) Thanks [@belgattitude](https://github.com/belgattitude)! - Add the `DuckTableLoader` (`@flowblade/sqlduck/loader`) and `DuckSettingsManager.withSessionSettings`, `SqlDuck.toTable` now delegates to the loader and is deprecated. See `docs/loader.md` and the migration guide in `UPGRADE.md`.
  
  ```typescript
  import { DuckDBInstance } from "@duckdb/node-api";
  import {
    DuckDatabaseManager,
    DuckSettingsManager,
    Table,
    zodCodecs,
  } from "@flowblade/sqlduck";
  import {
    ChunkAppenderStrategy,
    DuckTableLoader,
  } from "@flowblade/sqlduck/loader";
  import * as z from "zod";
  
  const instance = await DuckDBInstance.create();
  const conn = await instance.connect();
  
  // Attach a file database, the loader checkpoints it once loaded
  const database = await new DuckDatabaseManager(conn).attach({
    type: "filesystem",
    alias: "sales",
    path: "./data/sales.db",
    options: { accessMode: "READ_WRITE" },
  });
  
  // The schema generates the CREATE TABLE DDL and the value converters
  const orderSchema = z.object({
    id: z.int32().meta({ primaryKey: true }),
    customer: z.string(),
    amount: z.float64(),
    quantity: z.nullable(zodCodecs.bigintToString), // BIGINT
    created_at: zodCodecs.dateToString, // TIMESTAMP
  });
  
  // Any sync or async iterable: arrays, generators, database streams...
  async function* getOrders(): AsyncGenerator<z.input<typeof orderSchema>> {
    yield {
      id: 1,
      customer: "John",
      amount: 10.5,
      quantity: 2n,
      created_at: new Date(),
    };
  }
  
  const loader = new DuckTableLoader({
    conn,
    // Optional, the default strategy uses the DuckDB appender
    strategy: new ChunkAppenderStrategy({
      chunkSize: 2048, // rows per chunk, default and max 2048
      flushEveryRows: 204_800, // default
    }),
  });
  
  // Optional, override DuckDB settings for this connection only, restored after the load
  const result = await new DuckSettingsManager(conn).withSessionSettings(
    { preserve_insertion_order: false },
    () =>
      loader.load({
        table: new Table({ name: "orders", database: database.alias }),
        schema: orderSchema,
        rows: getOrders(),
        // "create" (default), "createOrReplace", "createIfNotExists" or "append"
        mode: "createOrReplace",
        // Default: checkpoint once loaded when the database is stored in a file
        checkpoint: { everyRows: 1_000_000, onComplete: true },
        progress: {
          intervalMs: 1000, // default, or everyRows: 100_000
          onProgress: ({ totalRows, rowsPerSecond }) => {
            console.log(`${totalRows} rows loaded, ${rowsPerSecond} rows/s`);
          },
        },
        signal: AbortSignal.timeout(60_000),
      })
  );
  
  // { timeMs, totalRows, createTableDDL, strategy: "chunkAppender", mode: "createOrReplace" }
  console.log(`Loaded ${result.totalRows} rows in ${result.timeMs}ms`);
  ```
  
  **Breaking**: `toTable` no longer accepts `preserveInsertionOrder`. It used a plain `SET`, which DuckDB applies to every connection of the instance, not only the one running the load. Wrap the call to change the setting for that connection only:
  
  ```typescript
  import { DuckSettingsManager } from "@flowblade/sqlduck";
  
  await new DuckSettingsManager(conn).withSessionSettings(
    { preserve_insertion_order: false },
    () => sqlDuck.toTable({ table, schema, rowStream })
  );
  ```
  
  - loader: pluggable load strategies, `ChunkAppenderStrategy` (default, DuckDB appender), `RowAppenderStrategy` (reports the row and column of a failing value) and `PreparedInsertStrategy` (upserts with `onConflict: 'ignore' | 'replace'`).
  - loader: modes `create`, `createOrReplace`, `createIfNotExists` and `append`, an existing table must have the schema columns in the same order.
  - loader: progress every `intervalMs` (default 1000ms, independent of the chunk size) or `everyRows`, checkpoints and flushes counted in rows (`checkpoint.everyRows`, `flushEveryRows`).
  - loader: checkpoint once loaded by default when the table database is stored in a file (detected with `duckdb_databases()`, also for tables without `databaseName`).
  - settings: `DuckSettingsManager.withSessionSettings(settings, fn)` overrides settings for one connection (`SET SESSION`) and restores them, `DuckSessionSettings`, `DuckGlobalSettings` and `DuckSettings` types are generated from DuckDB.
  - `DuckDatabaseManager.checkpoint()` quotes the database name instead of validating it as an alias, names derived from a file name (ie: `my-data` for `my-data.db`) no longer throw.
  - toTable: `rowStream` accepts any sync or async iterable (ie: arrays), codec fields accept their input type (ie: `bigint` for `zodCodecs.bigintToString`).
  - toTable: errors and logs now read `Failed to load data into table '<table>'` and `Loaded <n> rows into table '<table>'`, a table in a database that is not attached fails before the table is created.
  - toTable: `onChunkAppended` stats no longer report an infinite `rowsPerSecond` for chunks appended in under a millisecond.

## 0.43.1

### Patch Changes

- Updated dependencies [[`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46), [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46), [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46), [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46), [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46), [`d5bb2e1`](https://github.com/belgattitude/flowblade/commit/d5bb2e1d76ff5973821bd3d91c44f7b8437b2f46)]:
  - @flowblade/core@0.7.0
  - @flowblade/source-duckdb@0.33.0

## 0.43.0

### Minor Changes

- [#1443](https://github.com/belgattitude/flowblade/pull/1443) [`d2870ed`](https://github.com/belgattitude/flowblade/commit/d2870ede1cb82381babf1783e4114b5317e06c2c) Thanks [@belgattitude](https://github.com/belgattitude)! - Support `@duckdb/node-api` 2.0, peer dependency is now `^1.5.6-r.1 || ^2.0.0-r.1`.
  
  - source-duckdb: `stream()` closes the DuckDB result when the stream is left early (break / return / failure). Since DuckDB 2.0, an unfinished streaming result blocks the connection from running another query.
  - sqlduck: `attachOrReplace()` with `runDetachIfAttachOrReplaceFailWithAlreadyAttached` recognizes the DuckDB 2.0 "Unique file handle conflict" error, now reported as `Resource In Use Error` instead of `Binder Error`.
  - sqlduck: the `TIMESTAMP_TZ_NS` type added in DuckDB 2.0 is reported as unsupported by the column converters.

### Patch Changes

- Updated dependencies [[`d2870ed`](https://github.com/belgattitude/flowblade/commit/d2870ede1cb82381babf1783e4114b5317e06c2c)]:
  - @flowblade/source-duckdb@0.32.0

## 0.42.1

### Patch Changes

- [#1438](https://github.com/belgattitude/flowblade/pull/1438) [`b1d4d53`](https://github.com/belgattitude/flowblade/commit/b1d4d53abb4c25fbde06c012005c4c09bc434817) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with latest dx, no code change
- Updated dependencies [[`b1d4d53`](https://github.com/belgattitude/flowblade/commit/b1d4d53abb4c25fbde06c012005c4c09bc434817)]:
  - @flowblade/core@0.6.1
  - @flowblade/source-duckdb@0.31.1
  - @flowblade/sql-tag@0.5.1

## 0.42.0

### Minor Changes

- [#1435](https://github.com/belgattitude/flowblade/pull/1435) [`7d7c53b`](https://github.com/belgattitude/flowblade/commit/7d7c53b062e262bc36f4d243af010f818cfb04cf) Thanks [@belgattitude](https://github.com/belgattitude)! - Abort signal and error cause for `withMaterializedKyselyQuery()`, LogTape placeholders in all logs.
  
  - `withMaterializedKyselyQuery()` accepts an abort `signal`: it stops the kysely query stream and `toTable()`, and is given to the `query` callback (ie: `dsDuck.query(sql, { signal })`). A materialization failure keeps the original error as `error.cause`.
  - Log messages use LogTape placeholders, values (table, database, rows, time, error message...) are passed as properties. An error message containing `{...}` (ie: DuckDB struct literals) is no longer read as a placeholder. The rendered messages are unchanged, except they now always show the full table name. Thrown error messages are unchanged.
  - Fix the "Couldn't create directory" warning that logged a literal `.message`.

- [#1433](https://github.com/belgattitude/flowblade/pull/1433) [`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24) Thanks [@belgattitude](https://github.com/belgattitude)! - Declare the required Node.js version: `>=22.18.0`, aligned with the other `@flowblade` packages.

### Patch Changes

- [#1435](https://github.com/belgattitude/flowblade/pull/1435) [`7d7c53b`](https://github.com/belgattitude/flowblade/commit/7d7c53b062e262bc36f4d243af010f818cfb04cf) Thanks [@belgattitude](https://github.com/belgattitude)! - Faster `TIMESTAMP` column conversion (~45-80% on the converter benchmark): the microseconds value is computed directly, without an intermediate milliseconds value and `try/catch`.

- [#1435](https://github.com/belgattitude/flowblade/pull/1435) [`7d7c53b`](https://github.com/belgattitude/flowblade/commit/7d7c53b062e262bc36f4d243af010f818cfb04cf) Thanks [@belgattitude](https://github.com/belgattitude)! - Escape values interpolated in SQL and make `toTable()` more robust.
  
  - `DuckExtensionsManager.install()` rejects invalid extension names, `search({ name })`, `DuckSettingsManager.getCurrentSettings()` and the database attach (`path`, `encryptionKey` and other string options) now escape their values, a value containing a quote can't break or inject SQL anymore.
  - `toTable()` restores `preserve_insertion_order` even when the appender can't be created.
  - `toTable()` awaits an `onChunkAppended` callback returning a promise even when it isn't an `async` function (backpressure, rejections fail the insertion instead of being unhandled).
  - `toTable()` no longer hides the original error when the appender also fails to close.
  - `DuckDatabaseManager.createDatabaseFile()` closes the DuckDB instance it opens, the file lock was kept until the process exit (another process couldn't open the file).

- [#1435](https://github.com/belgattitude/flowblade/pull/1435) [`7d7c53b`](https://github.com/belgattitude/flowblade/commit/7d7c53b062e262bc36f4d243af010f818cfb04cf) Thanks [@belgattitude](https://github.com/belgattitude)! - Faster `toTable()` with sync row sources, path validation fix.
  
  - `toTable()` reads synchronous row sources (generators, arrays) with `for...of` instead of `for await`, which wrapped every row in a promise: ~11% faster on a 200k rows / 9 columns insertion. Async sources are unchanged.
  - The database `path` validation (zod and valibot) normalizes every backslash, not only the first one (ie: `/data\sub\db.duckdb` was rejected).
- Updated dependencies [[`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24), [`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24), [`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24)]:
  - @flowblade/core@0.6.0
  - @flowblade/source-duckdb@0.31.0
  - @flowblade/sql-tag@0.5.0

## 0.41.1

### Patch Changes

- [#1426](https://github.com/belgattitude/flowblade/pull/1426) [`f6feeff`](https://github.com/belgattitude/flowblade/commit/f6feeff1fb3cbb4db2cce8a9b6c1b03e74466984) Thanks [@belgattitude](https://github.com/belgattitude)! - Apply the new shared lint rules (no non-null assertions, no explicit any, exhaustive switches, unused vars...).
  
  - `QResult.map` on a success result whose `data` is `undefined` now returns the error `"mapper: no rows to map"` (was a raw `TypeError` message). Empty results (`[]`) are not affected and still map to `[]`.
  - `queryOrThrow` in `source-duckdb` and `source-kysely` now relies on `QResult.getOrThrow`, error message is unchanged.
  - `sqlduck`: `rowsToColumnsChunks` iterates keys with `for...of`, measured ~7% faster on wide (26 columns) rows.
- Updated dependencies [[`ccef41f`](https://github.com/belgattitude/flowblade/commit/ccef41f2d7ecdef56f06cb9c025804f09c946b4d), [`f6feeff`](https://github.com/belgattitude/flowblade/commit/f6feeff1fb3cbb4db2cce8a9b6c1b03e74466984)]:
  - @flowblade/core@0.5.1
  - @flowblade/source-duckdb@0.30.4
  - @flowblade/sql-tag@0.4.2

## 0.41.0

### Minor Changes

- [#1350](https://github.com/belgattitude/flowblade/pull/1350) [`73ba5db`](https://github.com/belgattitude/flowblade/commit/73ba5dbac9b72d7700ceb14889b83513da7ba615) Thanks [@{](https://github.com/{)! - Add experimental `withMaterializedKyselyQuery` and `KyselyQueryWithZodSchema` to
  `@flowblade/sqlduck/kysely`
  
  > ⚠️ **Experimental**: the materialized query API is not stable yet and may
  > change in a minor release.
  
  `withMaterializedKyselyQuery` streams the rows of a Kysely query (e.g. from
  mssql or postgres) into a temporary DuckDB table, runs your query on it, then
  drops the table, whether the query succeeds, fails or throws.
  
  - `KyselyQueryWithZodSchema` pairs a Kysely select query with the zod schema
    used to create the temporary table. TypeScript reports an error when the
    schema doesn't match the selected columns. Use `getQuery()` and `getSchema()`
    to read them back.
  - the temporary table can be created in a specific `database` (e.g. an attached
    file database) and `schema`. Both must be valid, non-reserved DuckDB
    identifiers, otherwise an error result is returned and the query isn't run.
  - on success, a `materialization` span (ddl, affectedRows, timeMs, tableName) is
    prepended to the result meta. It relies on the new `@flowblade/core` span
    features: `QMetaMaterializationSpan` and `QMeta.prependSpan()`.
  - materialization errors are returned as a `QResult` error.
  
  ```typescript
  import { DuckDBInstance } from "@duckdb/node-api";
  import {
      createKyselyMssqlDialect,
      TediousConnUtils,
  } from "@flowblade/source-kysely";
  import { sql } from "@flowblade/sql-tag";
  import {
      KyselyQueryWithZodSchema,
      withMaterializedKyselyQuery,
  } from "@flowblade/sqlduck/kysely";
  import { Kysely } from "kysely";
  import * as z from "zod";
  
  // Source database: any Kysely instance (here mssql)
  type DB = {
   id: number; name: string };
  };
  const db = new Kysely<DB>({
      dialect: createKyselyMssqlDialect({
          tediousConfig: TediousConnUtils.fromJdbcDsn(
              "sqlserver://localhost:1433;database=db;user=sa;password=pwd"
          ),
      }),
  });
  
  // Target duckdb connection
  const instance = await DuckDBInstance.create();
  const conn = await instance.connect();
  
  const table = new KyselyQueryWithZodSchema({
      query: db.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
  });
  
  const result = await withMaterializedKyselyQuery({
      duckConn: conn, // DuckDBConnection or DuckdbDatasource
      table,
      query: ({ dsDuck, table }) =>
          dsDuck.query(
              sql<{ id: number; name: string }>`
                  SELECT id, name FROM ${sql.raw(table.getFullName())} WHERE id < 1000
              `
          ),
  });
  ```
  
  `ensureZodTableSchema<Row>()` (from `@flowblade/sqlduck/zod`) now accepts row
  types with arrays of dates (e.g. `Date[]` or `(Date | null)[]`). Before, such a
  `Row` was rejected with `Type 'Row' does not satisfy the constraint`.
  
  ```typescript
  import { ensureZodTableSchema } from "@flowblade/sqlduck/zod";
  import * as z from "zod";
  
  type Row = { id: number; dates: Date[] };
  
  const schema = ensureZodTableSchema<Row>(
      z.strictObject({ id: z.number(), dates: z.array(z.date()) })
  );
  ```

### Patch Changes

- [#1350](https://github.com/belgattitude/flowblade/pull/1350) [`73ba5db`](https://github.com/belgattitude/flowblade/commit/73ba5dbac9b72d7700ceb14889b83513da7ba615) Thanks [@belgattitude](https://github.com/belgattitude)! - Update `@logtape/logtape` to `^2.4.0` (latest)
- Updated dependencies [[`73ba5db`](https://github.com/belgattitude/flowblade/commit/73ba5dbac9b72d7700ceb14889b83513da7ba615), [`73ba5db`](https://github.com/belgattitude/flowblade/commit/73ba5dbac9b72d7700ceb14889b83513da7ba615)]:
  - @flowblade/core@0.5.0
  - @flowblade/source-duckdb@0.30.3

## 0.40.0

### Minor Changes

- [#1420](https://github.com/belgattitude/flowblade/pull/1420) [`0953933`](https://github.com/belgattitude/flowblade/commit/09539335c98321a039582e9d4073bc7f864720c2) Thanks [@belgattitude](https://github.com/belgattitude)! - Support enums from zod schemas to improve ETL performance
  
  - `z.enum([...])` columns and `z.array(z.enum([...]))` list columns are created as DuckDB `ENUM` (declared inline in the `CREATE TABLE`). Values are stored as small integer codes, which reduces storage and speeds up filtering and grouping compared to `VARCHAR`. Values outside the enum are rejected when appending.
  - List items now follow the same type inference as columns: `z.array(z.uuid())` → `UUID[]`, `z.array(z.iso.date())` → `DATE[]`, `z.array(z.iso.datetime())` → `TIMESTAMP_MS[]` and `z.array(zodCodecs.bigintToString)` → `BIGINT[]` (previously `VARCHAR[]`).
  - Fix `toTable` failing with `Unsupported duck type` on `TIMESTAMP` and `TIMESTAMP[]` columns (`duckdbType: "TIMESTAMP"` / `"TIMESTAMP[]"`).
  - Add a [Zod to DuckDB types](https://github.com/belgattitude/flowblade/blob/main/packages/sqlduck/docs/duckdb_zod_schema_types.md) reference, replacing `README_TYPES.md`.
  
  **Breaking:** tables created by a previous version with `IF_NOT_EXISTS` keep their `VARCHAR[]` list columns, appending to them now fails with a type mismatch. Recreate the table (ie: `create: "CREATE_OR_REPLACE"`) or set the previous type explicitly with `.meta({ duckdbType: "VARCHAR[]" })`.

## 0.39.2

### Patch Changes

- [#1411](https://github.com/belgattitude/flowblade/pull/1411) [`489125f`](https://github.com/belgattitude/flowblade/commit/489125fd0bf82e9869082f281675d43057327a26) Thanks [@belgattitude](https://github.com/belgattitude)! - Relint code for best practices
- Updated dependencies [[`489125f`](https://github.com/belgattitude/flowblade/commit/489125fd0bf82e9869082f281675d43057327a26)]:
  - @flowblade/core@0.4.3
  - @flowblade/source-duckdb@0.30.2
  - @flowblade/sql-tag@0.4.1

## 0.39.1

### Patch Changes

- [#1407](https://github.com/belgattitude/flowblade/pull/1407) [`9213925`](https://github.com/belgattitude/flowblade/commit/92139257a92829f2fbcdba62403cf61daa79fd12) Thanks [@belgattitude](https://github.com/belgattitude)! - Support DECIMAL width and scale
  
  - Value converters now use the column's DECIMAL width and scale instead of a hardcoded DECIMAL(18,3)
  - Zod schemas can declare an explicit precision with `duckdbType: "DECIMAL(10,2)"` (a bare `"DECIMAL"` still maps to DECIMAL(18,3))
  - DECIMAL inferred from `multipleOf` widens beyond 18 (up to 38) when the `min` / `max` bounds or the scale require it
  - Fix `multipleOf` in exponent notation (ie: `1e-7`) being inferred as BIGINT instead of DECIMAL(18,7)

## 0.39.0

### Minor Changes

- [#1404](https://github.com/belgattitude/flowblade/pull/1404) [`38d98a7`](https://github.com/belgattitude/flowblade/commit/38d98a79e7ae06d360edc309ea0b18ee3cbb220e) Thanks [@belgattitude](https://github.com/belgattitude)! - Add an optional `signal` (AbortSignal) to `SqlDuck.toTable`, `rowsToColumnsChunks` and `rowsToConvertedColumnsChunks`: once aborted, the iteration throws `signal.reason` and closes the row source. `toTable` rejects with the unwrapped reason so `AbortError` can be detected, keeps the chunks appended before the abort and skips the checkpoint.

### Patch Changes

- [#1404](https://github.com/belgattitude/flowblade/pull/1404) [`38d98a7`](https://github.com/belgattitude/flowblade/commit/38d98a79e7ae06d360edc309ea0b18ee3cbb220e) Thanks [@belgattitude](https://github.com/belgattitude)! - Faster `toTable` row conversion: rows are now filled by a function compiled with `new Function` (unrolled columns, static property access, one call site per converter). It falls back to the generic loops when compilation isn't allowed (ie: CSP forbidding eval).

- [#1404](https://github.com/belgattitude/flowblade/pull/1404) [`38d98a7`](https://github.com/belgattitude/flowblade/commit/38d98a79e7ae06d360edc309ea0b18ee3cbb220e) Thanks [@belgattitude](https://github.com/belgattitude)! - `toTable` is ~30% faster on file databases: the default `flushSyncFrequency` goes from 10 to 100 chunks (every 204,800 rows with the default chunkSize). Pass `flushSyncFrequency: 10` to keep the previous behaviour.

## 0.38.3

### Patch Changes

- [#1402](https://github.com/belgattitude/flowblade/pull/1402) [`7957220`](https://github.com/belgattitude/flowblade/commit/79572209eb74f26a303db292918e2edef69b43e4) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix toTable failing on UUID columns and on BIGINT[] (or other converted type) list columns
  
  - `DuckValueConverter.toUUID` now returns a `DuckDBUUIDValue` instead of a bigint
  - List items are converted according to the list value type (ie: numbers or strings to bigint for BIGINT[])

- [#1402](https://github.com/belgattitude/flowblade/pull/1402) [`7957220`](https://github.com/belgattitude/flowblade/commit/79572209eb74f26a303db292918e2edef69b43e4) Thanks [@belgattitude](https://github.com/belgattitude)! - Faster DuckValueConverter: string dates/timestamps (~2x), uuid (~1.8x) and decimal from number (~7x)
  
  - Fix timestamps strings ending with a lowercase `z` throwing a RangeError
  - Decimal conversion now throws a RangeError for NaN, Infinity or values not fitting in the DECIMAL(width, scale) instead of silently inserting 0

- [#1402](https://github.com/belgattitude/flowblade/pull/1402) [`7957220`](https://github.com/belgattitude/flowblade/commit/79572209eb74f26a303db292918e2edef69b43e4) Thanks [@belgattitude](https://github.com/belgattitude)! - Faster toTable (~13% on node, ~6% on bun) with a specialized rowsToConvertedColumnsChunks

## 0.38.2

### Patch Changes

- [#1398](https://github.com/belgattitude/flowblade/pull/1398) [`0cc76dd`](https://github.com/belgattitude/flowblade/commit/0cc76ddee5badda4432d0f2f16ab06a8e2a0456c) Thanks [@belgattitude](https://github.com/belgattitude)! - Optimize timestamp conversions

## 0.38.1

### Patch Changes

- [#1395](https://github.com/belgattitude/flowblade/pull/1395) [`b4c728a`](https://github.com/belgattitude/flowblade/commit/b4c728ab8dccac395700a60da494957228817258) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to latest
- Updated dependencies [[`b4c728a`](https://github.com/belgattitude/flowblade/commit/b4c728ab8dccac395700a60da494957228817258)]:
  - @flowblade/core@0.4.2
  - @flowblade/source-duckdb@0.30.1

## 0.38.0

### Minor Changes

- [#1392](https://github.com/belgattitude/flowblade/pull/1392) [`69aa44a`](https://github.com/belgattitude/flowblade/commit/69aa44a23d963f725f81d44c2c48958ac85c8fdf) Thanks [@belgattitude](https://github.com/belgattitude)! - Support @duckdb/node-api 1.5.6-r.1

### Patch Changes

- Updated dependencies [[`69aa44a`](https://github.com/belgattitude/flowblade/commit/69aa44a23d963f725f81d44c2c48958ac85c8fdf)]:
  - @flowblade/source-duckdb@0.30.0

## 0.37.11

### Patch Changes

- [#1390](https://github.com/belgattitude/flowblade/pull/1390) [`d92d2a6`](https://github.com/belgattitude/flowblade/commit/d92d2a6b94028ef2571d9ef7b42055f1db8d5089) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to latest 2.3.9
- Updated dependencies [[`d92d2a6`](https://github.com/belgattitude/flowblade/commit/d92d2a6b94028ef2571d9ef7b42055f1db8d5089)]:
  - @flowblade/core@0.4.1
  - @flowblade/source-duckdb@0.29.1

## 0.37.10

### Patch Changes

- Updated dependencies [[`55b813c`](https://github.com/belgattitude/flowblade/commit/55b813c92b8b92aa85f66663808b355ef70fff48)]:
  - @flowblade/core@0.4.0
  - @flowblade/source-duckdb@0.29.0
  - @flowblade/sql-tag@0.4.0

## 0.37.9

### Patch Changes

- [#1381](https://github.com/belgattitude/flowblade/pull/1381) [`582dfa1`](https://github.com/belgattitude/flowblade/commit/582dfa190ba73e340b1fec96800ba4f85c20cb44) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to 2.3.8
- Updated dependencies [[`582dfa1`](https://github.com/belgattitude/flowblade/commit/582dfa190ba73e340b1fec96800ba4f85c20cb44)]:
  - @flowblade/source-duckdb@0.28.3

## 0.37.8

### Patch Changes

- [#1380](https://github.com/belgattitude/flowblade/pull/1380) [`2f0e75f`](https://github.com/belgattitude/flowblade/commit/2f0e75fddaa85a35b19993e712c1e926b548d9b0) Thanks [@belgattitude](https://github.com/belgattitude)! - Add preserverInsertionOrder option

- [#1378](https://github.com/belgattitude/flowblade/pull/1378) [`2c71d0b`](https://github.com/belgattitude/flowblade/commit/2c71d0b12d96855dedb61405f05e37e88d55d7dc) Thanks [@belgattitude](https://github.com/belgattitude)! - Minor performance 1.05x on nodejs (v8 optimization)

- [#1380](https://github.com/belgattitude/flowblade/pull/1380) [`2f0e75f`](https://github.com/belgattitude/flowblade/commit/2f0e75fddaa85a35b19993e712c1e926b548d9b0) Thanks [@belgattitude](https://github.com/belgattitude)! - Add new benchmarks

## 0.37.7

### Patch Changes

- [#1372](https://github.com/belgattitude/flowblade/pull/1372) [`512e273`](https://github.com/belgattitude/flowblade/commit/512e273a11a0608438fdc29a85bc0578f9e37656) Thanks [@belgattitude](https://github.com/belgattitude)! - Minimum version of logtape to include upstream security fixes
- Updated dependencies [[`512e273`](https://github.com/belgattitude/flowblade/commit/512e273a11a0608438fdc29a85bc0578f9e37656), [`512e273`](https://github.com/belgattitude/flowblade/commit/512e273a11a0608438fdc29a85bc0578f9e37656)]:
  - @flowblade/core@0.3.2
  - @flowblade/source-duckdb@0.28.2
  - @flowblade/sql-tag@0.3.6

## 0.37.6

### Patch Changes

- [#1353](https://github.com/belgattitude/flowblade/pull/1353) [`3f74e46`](https://github.com/belgattitude/flowblade/commit/3f74e46d5006a191ca5c9cf7209136cc8d8b086f) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild using newly pnpm setup
- Updated dependencies [[`3f74e46`](https://github.com/belgattitude/flowblade/commit/3f74e46d5006a191ca5c9cf7209136cc8d8b086f)]:
  - @flowblade/core@0.3.1
  - @flowblade/source-duckdb@0.28.1

## 0.37.5

### Patch Changes

- [#1366](https://github.com/belgattitude/flowblade/pull/1366) [`bfff622`](https://github.com/belgattitude/flowblade/commit/bfff6226e0de0ef2662b9d1ea2624d0383acf217) Thanks [@belgattitude](https://github.com/belgattitude)! - Republish

## 0.37.4

### Patch Changes

- [#1363](https://github.com/belgattitude/flowblade/pull/1363) [`900501b`](https://github.com/belgattitude/flowblade/commit/900501b706a8436d55a89233df0cc729b6ad2387) Thanks [@belgattitude](https://github.com/belgattitude)! - Republish

## 0.37.3

### Patch Changes

- [#1361](https://github.com/belgattitude/flowblade/pull/1361) [`57da599`](https://github.com/belgattitude/flowblade/commit/57da59968ad2c781acd98fb53c1ffd290d835ace) Thanks [@belgattitude](https://github.com/belgattitude)! - Republish with latest changesets

## 0.37.2

### Patch Changes

- [#1356](https://github.com/belgattitude/flowblade/pull/1356) [`da3bc3a`](https://github.com/belgattitude/flowblade/commit/da3bc3aa4bfdd5a6334b9a6b204715299453893c) Thanks [@belgattitude](https://github.com/belgattitude)! - Release with changeset v3

## 0.37.1

### Patch Changes

- [#1354](https://github.com/belgattitude/flowblade/pull/1354) [`0cabc23`](https://github.com/belgattitude/flowblade/commit/0cabc234c9a42954c2fd7a68ae7829d8722e866e) Thanks [@belgattitude](https://github.com/belgattitude)! - No change, republishing

## 0.37.0

### Minor Changes

- [#1348](https://github.com/belgattitude/flowblade/pull/1348) [`6740eb1`](https://github.com/belgattitude/flowblade/commit/6740eb102f70af458229237f300fc753058c6c84) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix js to duckdbvalue conversion to support latest duckdb neo release

- [#1348](https://github.com/belgattitude/flowblade/pull/1348) [`6740eb1`](https://github.com/belgattitude/flowblade/commit/6740eb102f70af458229237f300fc753058c6c84) Thanks [@belgattitude](https://github.com/belgattitude)! - Duckdb node neo minimum version updated to 1.5.5-r5

- [#1348](https://github.com/belgattitude/flowblade/pull/1348) [`6740eb1`](https://github.com/belgattitude/flowblade/commit/6740eb102f70af458229237f300fc753058c6c84) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to latest

### Patch Changes

- Updated dependencies [[`6740eb1`](https://github.com/belgattitude/flowblade/commit/6740eb102f70af458229237f300fc753058c6c84)]:
  - @flowblade/source-duckdb@0.28.0
  - @flowblade/core@0.3.0

## 0.36.4

### Patch Changes

- [#1346](https://github.com/belgattitude/flowblade/pull/1346) [`0508230`](https://github.com/belgattitude/flowblade/commit/050823071af28214b351f393d3f270bacc9acf1c) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with latest tsdown, modernize monorepo

- Updated dependencies [[`0508230`](https://github.com/belgattitude/flowblade/commit/050823071af28214b351f393d3f270bacc9acf1c)]:
  - @flowblade/source-duckdb@0.27.1
  - @flowblade/sql-tag@0.3.5
  - @flowblade/core@0.2.30

## 0.36.3

### Patch Changes

- [#1339](https://github.com/belgattitude/flowblade/pull/1339) [`73557ec`](https://github.com/belgattitude/flowblade/commit/73557ecd9dde6ce57e9904406cb391efd37a1c98) Thanks [@belgattitude](https://github.com/belgattitude)! - Small internal fixes and linter rules

## 0.36.2

### Patch Changes

- [`3c85fee`](https://github.com/belgattitude/flowblade/commit/3c85fee2dd291a953d52f5a5929ac6d2d2dcbdde) Thanks [@belgattitude](https://github.com/belgattitude)! - Support for arrays/list in ensureZodTableSchema

## 0.36.1

### Patch Changes

- [#1334](https://github.com/belgattitude/flowblade/pull/1334) [`d20aee3`](https://github.com/belgattitude/flowblade/commit/d20aee3f2075882d3408e83c7e0663ed8fcda8e8) Thanks [@belgattitude](https://github.com/belgattitude)! - Make appender aware of list / variable array support

## 0.36.0

### Minor Changes

- [#1332](https://github.com/belgattitude/flowblade/pull/1332) [`32fc80a`](https://github.com/belgattitude/flowblade/commit/32fc80aff3bbb80592d62024ab76b291d8e53e89) Thanks [@belgattitude](https://github.com/belgattitude)! - Support for duckdb list (variable length array) from zod schemas. It automatically detects and converts `z.array(z.string())` to `VARCHAR[]`, `z.array(z.number())` to `INTEGER[]`, `z.array(z.boolean())` to `BOOLEAN[]`. When automatic inference isn't supported, you can provide a custom `duckdbType` for each field. The following custom types are now supported: `duckdbType: VARCHAR[] | INTEGER[] | BOOLEAN[] | BIGINT[] | DOUBLE[] | DATE[] | TIMESTAMP[]`. The complete list of supported types is exported as `SupportedCustomDuckDbTypes`

  ```typescript
  import * as z from "zod";

  export const zodSchema = z.strictObject({
    list_of_strings: z.array(z.string()),
    // Note that for bigints we need to explicitly specify the BIGINT type
    // This is because in openapi, bigints are represented as strings
    list_of_bigints_explicit: z.array(zodCodecs.bigintToString).meta({
      duckdbType: "BIGINT[]",
    }),
    list_of_numbers: z.array(z.number()),
    list_of_booleans: z.array(z.boolean()),
  });
  ```

  Will create the following table:

  ```sql
  CREATE OR REPLACE TABLE test (
      list_of_strings VARCHAR[] NOT NULL,
      list_of_bigints VARCHAR[] NOT NULL,
      list_of_numbers INTEGER[] NOT NULL,
      list_of_booleans BOOLEAN[] NOT NULL
  )
  ```

  ## Alternatively

  You can provide a custom `duckdbType` for each field.

## 0.35.0

### Minor Changes

- [#1321](https://github.com/belgattitude/flowblade/pull/1321) [`6cce3a8`](https://github.com/belgattitude/flowblade/commit/6cce3a82a19fc7740eb3a81b95bde9aa15c0e8b0) Thanks [@belgattitude](https://github.com/belgattitude)! - Add use(), getCurrentSchema(), getCurrentCatalog() and getCurrentDatabase() to DatabaseManager

  ```typescript
  const dbManager = new DuckDatabaseManager(conn);
  const database = dbManager.attach({ type: "memory", alias: "mydb" });

  await dbManager.use("mydb");

  const dbSchema = await dbManager.getCurrentSchema();
  const dbCatalog = await dbManager.getCurrentCatalog();
  const dbDatabase = await dbManager.getCurrentDatabase();
  ```

### Patch Changes

- [#1321](https://github.com/belgattitude/flowblade/pull/1321) [`6cce3a8`](https://github.com/belgattitude/flowblade/commit/6cce3a82a19fc7740eb3a81b95bde9aa15c0e8b0) Thanks [@belgattitude](https://github.com/belgattitude)! - Improve the hack for attachOrReplace, now creates a temp database is we can't detach because it's the default

## 0.34.0

### Minor Changes

- [#1317](https://github.com/belgattitude/flowblade/pull/1317) [`3831c63`](https://github.com/belgattitude/flowblade/commit/3831c635d867449991a921a5a9bb139b815ddbdb) Thanks [@belgattitude](https://github.com/belgattitude)! - The attachOrReplace can now force a detach if an already attached error is thrown

  ```typescript
  const db = await dbManager.attachOrReplace(
    {
      type: "filesystem",
      alias: "duckdb_second_attached_file",
      path: "/tmp/test.duckdb",
      options: {
        accessMode: "READ_ONLY",
      },
    },
    {
      // as tested on duckdb 1.5.5, the attach or replace might not work
      // and complain about already attached database. Set this to true
      // to implement a detach / attach if the attachOrReplace fails
      runDetachIfAttachOrReplaceFailWithAlreadyAttached: true,
    }
  );
  ```

## 0.33.0

### Minor Changes

- [`1014b7b`](https://github.com/belgattitude/flowblade/commit/1014b7bb01fe6db48d1d675d3f7b10cec6fcc531) Thanks [@belgattitude](https://github.com/belgattitude)! - Update logtape minimum version to 2.3.0

- [`5426392`](https://github.com/belgattitude/flowblade/commit/54263921a0a1127ede4fc1100d624270b92c072e) Thanks [@belgattitude](https://github.com/belgattitude)! - Export TableSchemaZod type

### Patch Changes

- Updated dependencies [[`1014b7b`](https://github.com/belgattitude/flowblade/commit/1014b7bb01fe6db48d1d675d3f7b10cec6fcc531)]:
  - @flowblade/source-duckdb@0.27.0

## 0.32.0

### Minor Changes

- [#1278](https://github.com/belgattitude/flowblade/pull/1278) [`4fc9c4d`](https://github.com/belgattitude/flowblade/commit/4fc9c4d16a1430f4e850626ebe24e69ea477d0c1) Thanks [@belgattitude](https://github.com/belgattitude)! - Add support for z.iso.date() and duckdb DATE type in table creation

  ```typescript
  const useSchema = z.object({
    name: z.string(),
    birth_date: z.iso.date(), // this will create a duckdb DATE column
    first_commit_date: z.nullable(z.iso.date()), // this will create a duckdb nullable DATE column
  });
  ```

  Also note tha

- [#1293](https://github.com/belgattitude/flowblade/pull/1293) [`7e3e040`](https://github.com/belgattitude/flowblade/commit/7e3e0406d42e762c0dd9ffd93a263271d16bed79) Thanks [@belgattitude](https://github.com/belgattitude)! - Minimum duckdb version from 1.5.4-r.1 to 1.5.5-r.2

### Patch Changes

- Updated dependencies [[`7e3e040`](https://github.com/belgattitude/flowblade/commit/7e3e0406d42e762c0dd9ffd93a263271d16bed79), [`7e3e040`](https://github.com/belgattitude/flowblade/commit/7e3e0406d42e762c0dd9ffd93a263271d16bed79)]:
  - @flowblade/source-duckdb@0.26.0

## 0.31.0

### Minor Changes

- [#1274](https://github.com/belgattitude/flowblade/pull/1274) [`84df980`](https://github.com/belgattitude/flowblade/commit/84df980529798feb15501a67187543839a537a21) Thanks [@belgattitude](https://github.com/belgattitude)! - Support custom date when specified as meta

  You can now specify a custom date type when using the `duckdbType` meta. The create table will now use duckdb DATE type instead of VARCHAR.

  ```typescript
  export const testFullSupportedColumnsZodSchema = z.strictObject({
    custom_date_only_type: z.string().meta({
      duckdbType: "DATE",
    }),
  });
  ```

  See https://duckdb.org/docs/lts/sql/data_types/date

## 0.30.1

### Patch Changes

- [#1271](https://github.com/belgattitude/flowblade/pull/1271) [`b51dafb`](https://github.com/belgattitude/flowblade/commit/b51dafbf953f233b58929bbd96c91807b4916b63) Thanks [@belgattitude](https://github.com/belgattitude)! - Minimum logtape is now 2.2.2 in peer-deps

  ```
  @logtape/logtape                   ^2.2.1  →  ^2.2.2
  ```

- Updated dependencies [[`b51dafb`](https://github.com/belgattitude/flowblade/commit/b51dafbf953f233b58929bbd96c91807b4916b63)]:
  - @flowblade/source-duckdb@0.25.1

## 0.30.0

### Minor Changes

- [#1244](https://github.com/belgattitude/flowblade/pull/1244) [`62b0d71`](https://github.com/belgattitude/flowblade/commit/62b0d71f02fa7290f94c2b55421b1842f722ce5d) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to logtape 2.2.0

### Patch Changes

- Updated dependencies [[`62b0d71`](https://github.com/belgattitude/flowblade/commit/62b0d71f02fa7290f94c2b55421b1842f722ce5d)]:
  - @flowblade/source-duckdb@0.25.0

## 0.29.0

### Minor Changes

- [#1234](https://github.com/belgattitude/flowblade/pull/1234) [`cef0302`](https://github.com/belgattitude/flowblade/commit/cef0302fe1fc22a14ffde17b1ece579c6d697ddf) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb 1.5.4-r.1

### Patch Changes

- [#1234](https://github.com/belgattitude/flowblade/pull/1234) [`cef0302`](https://github.com/belgattitude/flowblade/commit/cef0302fe1fc22a14ffde17b1ece579c6d697ddf) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to latest logtape 2.1.5

- Updated dependencies [[`cef0302`](https://github.com/belgattitude/flowblade/commit/cef0302fe1fc22a14ffde17b1ece579c6d697ddf), [`cef0302`](https://github.com/belgattitude/flowblade/commit/cef0302fe1fc22a14ffde17b1ece579c6d697ddf)]:
  - @flowblade/source-duckdb@0.24.0

## 0.28.1

### Patch Changes

- [#1221](https://github.com/belgattitude/flowblade/pull/1221) [`b6685b5`](https://github.com/belgattitude/flowblade/commit/b6685b533cb0e28486be13a036ae11ba50c339da) Thanks [@belgattitude](https://github.com/belgattitude)! - To latest logtape

- Updated dependencies [[`b6685b5`](https://github.com/belgattitude/flowblade/commit/b6685b533cb0e28486be13a036ae11ba50c339da)]:
  - @flowblade/source-duckdb@0.23.1

## 0.28.0

### Minor Changes

- [#1211](https://github.com/belgattitude/flowblade/pull/1211) [`0d1c466`](https://github.com/belgattitude/flowblade/commit/0d1c4662a27608766408523b0cdfeff6e4db8846) Thanks [@belgattitude](https://github.com/belgattitude)! - Initial support dor DECIMAL(18,3)

  ```typescript
  const testSchema = z.object({
    decimal_18_3: z.float32().meta({
      multipleOf: 0.001,
    }),
  });

  // Will create a table with a DECIMAL(18,3) column
  ```

## 0.27.0

### Minor Changes

- [#1208](https://github.com/belgattitude/flowblade/pull/1208) [`a570203`](https://github.com/belgattitude/flowblade/commit/a5702034c9372e7c1f59b60416c9a0bc14affd44) Thanks [@belgattitude](https://github.com/belgattitude)! - Export kysely helpers (experimental)

### Patch Changes

- Updated dependencies [[`a570203`](https://github.com/belgattitude/flowblade/commit/a5702034c9372e7c1f59b60416c9a0bc14affd44)]:
  - @flowblade/source-duckdb@0.23.0

## 0.26.0

### Minor Changes

- [#1206](https://github.com/belgattitude/flowblade/pull/1206) [`34bfa8b`](https://github.com/belgattitude/flowblade/commit/34bfa8b3a690a6ff624a0e92beb46545548023a3) Thanks [@belgattitude](https://github.com/belgattitude)! - Add getFileSize to FileSystemUtils

## 0.25.0

### Minor Changes

- [#1204](https://github.com/belgattitude/flowblade/pull/1204) [`f51ff8b`](https://github.com/belgattitude/flowblade/commit/f51ff8b24cb8756cbef89b365c2a6da744b84201) Thanks [@belgattitude](https://github.com/belgattitude)! - Add FileSystemUtils.join and sameFileAndExists

## 0.24.0

### Minor Changes

- [#1202](https://github.com/belgattitude/flowblade/pull/1202) [`abb351c`](https://github.com/belgattitude/flowblade/commit/abb351cdf98a5509305285ff5140eb7f4dcfac35) Thanks [@belgattitude](https://github.com/belgattitude)! - Add FileSystemUtil.isSamePath utility

## 0.23.0

### Minor Changes

- [#1200](https://github.com/belgattitude/flowblade/pull/1200) [`f803c45`](https://github.com/belgattitude/flowblade/commit/f803c450e875cf089c9c6bdc3ddb43ca41a90a19) Thanks [@belgattitude](https://github.com/belgattitude)! - Add getDatabaseByName, getDatabaseByPath helpers methods

- [#1200](https://github.com/belgattitude/flowblade/pull/1200) [`f803c45`](https://github.com/belgattitude/flowblade/commit/f803c450e875cf089c9c6bdc3ddb43ca41a90a19) Thanks [@belgattitude](https://github.com/belgattitude)! - Export FileSystemUtils from "@flowblade/sqlduck/filesystem"

## 0.22.0

### Minor Changes

- [#1198](https://github.com/belgattitude/flowblade/pull/1198) [`bc9b2ea`](https://github.com/belgattitude/flowblade/commit/bc9b2ea8821ba81876d836814749dec4d25d431e) Thanks [@belgattitude](https://github.com/belgattitude)! - rename detachIfExists into detachOrIgnore till it's supported in duckdb

## 0.21.0

### Minor Changes

- [#1196](https://github.com/belgattitude/flowblade/pull/1196) [`cdab5d5`](https://github.com/belgattitude/flowblade/commit/cdab5d5b07a3360d408fd297f390ac042a0ea25b) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb ^1.5.3-r.2

### Patch Changes

- Updated dependencies [[`cdab5d5`](https://github.com/belgattitude/flowblade/commit/cdab5d5b07a3360d408fd297f390ac042a0ea25b)]:
  - @flowblade/source-duckdb@0.22.0

## 0.20.0

### Minor Changes

- [#1194](https://github.com/belgattitude/flowblade/pull/1194) [`fe44a0c`](https://github.com/belgattitude/flowblade/commit/fe44a0c8ead9825fa09e43e50b5d81ca088680db) Thanks [@belgattitude](https://github.com/belgattitude)! - Add getDuckdbDatabases

### Patch Changes

- [#1194](https://github.com/belgattitude/flowblade/pull/1194) [`fe44a0c`](https://github.com/belgattitude/flowblade/commit/fe44a0c8ead9825fa09e43e50b5d81ca088680db) Thanks [@belgattitude](https://github.com/belgattitude)! - Add isAttached to duckdbManager

## 0.19.1

### Patch Changes

- [#1190](https://github.com/belgattitude/flowblade/pull/1190) [`ba90afa`](https://github.com/belgattitude/flowblade/commit/ba90afa75635cbe7bed0b6d3c797c7b7d6de1d8f) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix recovery mode option

## 0.19.0

### Minor Changes

- [#1187](https://github.com/belgattitude/flowblade/pull/1187) [`d03faf3`](https://github.com/belgattitude/flowblade/commit/d03faf30620d94701ebb61657eb8ac2c80745cb7) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb 1.5.3

### Patch Changes

- Updated dependencies [[`d03faf3`](https://github.com/belgattitude/flowblade/commit/d03faf30620d94701ebb61657eb8ac2c80745cb7)]:
  - @flowblade/source-duckdb@0.21.0

## 0.18.2

### Patch Changes

- [#1176](https://github.com/belgattitude/flowblade/pull/1176) [`58a6254`](https://github.com/belgattitude/flowblade/commit/58a6254d959974f590f4fd0cc23e285669febb7e) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb neo 1.5.2-r.2

- Updated dependencies [[`58a6254`](https://github.com/belgattitude/flowblade/commit/58a6254d959974f590f4fd0cc23e285669febb7e)]:
  - @flowblade/source-duckdb@0.20.9

## 0.18.1

### Patch Changes

- [#1171](https://github.com/belgattitude/flowblade/pull/1171) [`52b415e`](https://github.com/belgattitude/flowblade/commit/52b415e636d42252c82624a62da803717e8c6883) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix recoveryMode

## 0.18.0

### Minor Changes

- [#1169](https://github.com/belgattitude/flowblade/pull/1169) [`abd344c`](https://github.com/belgattitude/flowblade/commit/abd344c97a547ac42b865d6fbe3b2442531ad826) Thanks [@belgattitude](https://github.com/belgattitude)! - Add support for recoveryMode

## 0.17.6

### Patch Changes

- [#1165](https://github.com/belgattitude/flowblade/pull/1165) [`a07f4bf`](https://github.com/belgattitude/flowblade/commit/a07f4bfcf022c17990fe401fbb021a4bd9b62874) Thanks [@belgattitude](https://github.com/belgattitude)! - Logtape to v2.1.0

- Updated dependencies [[`a07f4bf`](https://github.com/belgattitude/flowblade/commit/a07f4bfcf022c17990fe401fbb021a4bd9b62874)]:
  - @flowblade/source-duckdb@0.20.8

## 0.17.5

### Patch Changes

- [#1132](https://github.com/belgattitude/flowblade/pull/1132) [`8900220`](https://github.com/belgattitude/flowblade/commit/8900220af07074476d8bad7534eee2cb3918872d) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild using tsdown 0.22

- Updated dependencies [[`8900220`](https://github.com/belgattitude/flowblade/commit/8900220af07074476d8bad7534eee2cb3918872d)]:
  - @flowblade/source-duckdb@0.20.7
  - @flowblade/sql-tag@0.3.4
  - @flowblade/core@0.2.29

## 0.17.4

### Patch Changes

- [#1121](https://github.com/belgattitude/flowblade/pull/1121) [`875dd44`](https://github.com/belgattitude/flowblade/commit/875dd44d61913a6e6c937327c2814e0f1de09ad4) Thanks [@belgattitude](https://github.com/belgattitude)! - logtape to ^2.0.7

- Updated dependencies [[`875dd44`](https://github.com/belgattitude/flowblade/commit/875dd44d61913a6e6c937327c2814e0f1de09ad4)]:
  - @flowblade/source-duckdb@0.20.6

## 0.17.3

### Patch Changes

- [#1117](https://github.com/belgattitude/flowblade/pull/1117) [`a966391`](https://github.com/belgattitude/flowblade/commit/a9663913ce04bcd8496a0ab956bd846188126161) Thanks [@belgattitude](https://github.com/belgattitude)! - Add DuckExtensionsManager and DuckSettingsManager

## 0.17.2

### Patch Changes

- [#1074](https://github.com/belgattitude/flowblade/pull/1074) [`7ef00e0`](https://github.com/belgattitude/flowblade/commit/7ef00e08b2eb8eb62416b91442415daeb8f1991f) Thanks [@belgattitude](https://github.com/belgattitude)! - Add ensureZodTableSchema utility helper

## 0.17.1

### Patch Changes

- [#1052](https://github.com/belgattitude/flowblade/pull/1052) [`094de6f`](https://github.com/belgattitude/flowblade/commit/094de6fc7ad40821ed347e2424b7415ed75aab5b) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb 1.5.2

- [#1052](https://github.com/belgattitude/flowblade/pull/1052) [`094de6f`](https://github.com/belgattitude/flowblade/commit/094de6fc7ad40821ed347e2424b7415ed75aab5b) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild using latest tsdown

- Updated dependencies [[`094de6f`](https://github.com/belgattitude/flowblade/commit/094de6fc7ad40821ed347e2424b7415ed75aab5b), [`094de6f`](https://github.com/belgattitude/flowblade/commit/094de6fc7ad40821ed347e2424b7415ed75aab5b)]:
  - @flowblade/source-duckdb@0.20.3
  - @flowblade/sql-tag@0.3.3
  - @flowblade/core@0.2.27

## 0.17.0

### Minor Changes

- [#1049](https://github.com/belgattitude/flowblade/pull/1049) [`f074941`](https://github.com/belgattitude/flowblade/commit/f07494129b298968cbb048517f09a24dbd193738) Thanks [@belgattitude](https://github.com/belgattitude)! - Rename onDataAppended to onChunkAppended

- [#1049](https://github.com/belgattitude/flowblade/pull/1049) [`f074941`](https://github.com/belgattitude/flowblade/commit/f07494129b298968cbb048517f09a24dbd193738) Thanks [@belgattitude](https://github.com/belgattitude)! - Added new params for tuning appender

  ```
  flushSyncFrequency: 10, // flush after every 10 chunks
  onChunkAppendedFrequency: 1, // multiple of chunks
  ```

- [#1049](https://github.com/belgattitude/flowblade/pull/1049) [`f074941`](https://github.com/belgattitude/flowblade/commit/f07494129b298968cbb048517f09a24dbd193738) Thanks [@belgattitude](https://github.com/belgattitude)! - Improve performance of appender

### Patch Changes

- [#1051](https://github.com/belgattitude/flowblade/pull/1051) [`0c18879`](https://github.com/belgattitude/flowblade/commit/0c188792bda5676b2e4a2a267fe3418ad5f7dcc4) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb node-api 1.5.1-r.2

- Updated dependencies [[`0c18879`](https://github.com/belgattitude/flowblade/commit/0c188792bda5676b2e4a2a267fe3418ad5f7dcc4)]:
  - @flowblade/source-duckdb@0.20.2

## 0.16.0

### Minor Changes

- [#1047](https://github.com/belgattitude/flowblade/pull/1047) [`c25cdba`](https://github.com/belgattitude/flowblade/commit/c25cdbaf6e33a6df85e26bf01cd39c82246ad8ad) Thanks [@belgattitude](https://github.com/belgattitude)! - Replace duckdb timestamp by TIMESTAMP_MS in table creation

- [#1047](https://github.com/belgattitude/flowblade/pull/1047) [`c25cdba`](https://github.com/belgattitude/flowblade/commit/c25cdbaf6e33a6df85e26bf01cd39c82246ad8ad) Thanks [@belgattitude](https://github.com/belgattitude)! - Support TINYINT when values are in the -127/128 range

- [#1047](https://github.com/belgattitude/flowblade/pull/1047) [`c25cdba`](https://github.com/belgattitude/flowblade/commit/c25cdbaf6e33a6df85e26bf01cd39c82246ad8ad) Thanks [@belgattitude](https://github.com/belgattitude)! - Add support for zod.enum

- [#1047](https://github.com/belgattitude/flowblade/pull/1047) [`c25cdba`](https://github.com/belgattitude/flowblade/commit/c25cdbaf6e33a6df85e26bf01cd39c82246ad8ad) Thanks [@belgattitude](https://github.com/belgattitude)! - Improve conversion a string dates

## 0.15.0

### Minor Changes

- [#1045](https://github.com/belgattitude/flowblade/pull/1045) [`88cc68d`](https://github.com/belgattitude/flowblade/commit/88cc68db8929bbe16719f3f6a0c0b008999df905) Thanks [@belgattitude](https://github.com/belgattitude)! - Add createDatabaseFile util

## 0.14.0

### Minor Changes

- [#1043](https://github.com/belgattitude/flowblade/pull/1043) [`3183d6c`](https://github.com/belgattitude/flowblade/commit/3183d6c739864c3cf422a748cef4963a636cb17f) Thanks [@belgattitude](https://github.com/belgattitude)! - Initial support for valibot

- [#1043](https://github.com/belgattitude/flowblade/pull/1043) [`3183d6c`](https://github.com/belgattitude/flowblade/commit/3183d6c739864c3cf422a748cef4963a636cb17f) Thanks [@belgattitude](https://github.com/belgattitude)! - Expose parseDuckDSNZod utility

### Patch Changes

- [#1043](https://github.com/belgattitude/flowblade/pull/1043) [`3183d6c`](https://github.com/belgattitude/flowblade/commit/3183d6c739864c3cf422a748cef4963a636cb17f) Thanks [@belgattitude](https://github.com/belgattitude)! - DatabaseManager change loglevel to debug by default

## 0.13.0

### Minor Changes

- [#1041](https://github.com/belgattitude/flowblade/pull/1041) [`903b7dc`](https://github.com/belgattitude/flowblade/commit/903b7dc7cfe59e093cb171ae79efd5e4c189a615) Thanks [@belgattitude](https://github.com/belgattitude)! - Ensure autoCheckpointing is called for every chunk appended

  This can reduce memory usage by 100x depending on the source data.

## 0.12.0

### Minor Changes

- [#1038](https://github.com/belgattitude/flowblade/pull/1038) [`678b5fa`](https://github.com/belgattitude/flowblade/commit/678b5fa2a310692c592bc211eec3f5687d033862) Thanks [@belgattitude](https://github.com/belgattitude)! - Export /zod schemas for validation with zod

- [#1038](https://github.com/belgattitude/flowblade/pull/1038) [`678b5fa`](https://github.com/belgattitude/flowblade/commit/678b5fa2a310692c592bc211eec3f5687d033862) Thanks [@belgattitude](https://github.com/belgattitude)! - Move to esm only.

## 0.11.0

### Minor Changes

- [#1036](https://github.com/belgattitude/flowblade/pull/1036) [`82c8f2d`](https://github.com/belgattitude/flowblade/commit/82c8f2d7642e5adae9b8df0938b13c99469c0a63) Thanks [@belgattitude](https://github.com/belgattitude)! - Add DuckDatabaseManager to ease common operations

  ```typescript
  import { DuckDatabaseManager } from "@flowblade/sqlduck";
  import { conn } from "./db.config.ts";

  const dbManager = new DuckDatabaseManager(conn);
  const database = await dbManager.attach({
    type: ":memory:", // can be 'duckdb', ...
    alias: "mydb",
    options: { COMPRESS: "false" },
  });
  ```

## 0.10.0

### Minor Changes

- [#1034](https://github.com/belgattitude/flowblade/pull/1034) [`30a7f86`](https://github.com/belgattitude/flowblade/commit/30a7f86995ce3be69046b2911a7d35d4f5c48f0e) Thanks [@belgattitude](https://github.com/belgattitude)! - Add @logtape/logtape support

## 0.9.0

### Minor Changes

- [#1032](https://github.com/belgattitude/flowblade/pull/1032) [`dbd56d4`](https://github.com/belgattitude/flowblade/commit/dbd56d4818bf721c477739252146d21ad37b319e) Thanks [@belgattitude](https://github.com/belgattitude)! - Improve getTableFromZod by allowing more types

  # DOCTYPES

  ## Zod -> DuckDB

  | Zod                                                                                                       | DuckDB                     |
  | --------------------------------------------------------------------------------------------------------- | -------------------------- |
  | `z.string()`, `z.email()`, `z.url()`, `z.cuid()`, `z.cuid2()`, `z.ulid()`, `z.iso.date()`, `z.iso.time()` | `VARCHAR`                  |
  | `z.iso.datetime()`, `zodCodecs.dateToString`                                                              | `TIMESTAMP`                |
  | `z.uuid()`, `z.uuidv7()`                                                                                  | `UUID`                     |
  | `z.boolean()`                                                                                             | `BOOLEAN`                  |
  | `z.int32()`                                                                                               | `INTEGER`                  |
  | `z.float32()`                                                                                             | `FLOAT`                    |
  | `z.float64()`                                                                                             | `DOUBLE`                   |
  | `z.number()`                                                                                              | inferred, default `BIGINT` |
  | `zodCodecs.bigintToString`                                                                                | `BIGINT`                   |

  ## Numeric inference

  - signed: `TINYINT` -> `SMALLINT` -> `INTEGER` -> `BIGINT` -> `HUGEINT`
  - unsigned: `UTINYINT` -> `USMALLINT` -> `UINTEGER` -> `UBIGINT` -> `UHUGEINT`
  - floats: `FLOAT` if float32 range, else `DOUBLE`

  ## Notes

  - nullable only affects `NOT NULL`
  - `meta({ primaryKey: true })` -> `PRIMARY KEY`
  - `z.number()` falls back to `BIGINT` without min/max
  - nested `z.object(...)` is not supported

## 0.8.3

### Patch Changes

- [#1028](https://github.com/belgattitude/flowblade/pull/1028) [`f5b5f2a`](https://github.com/belgattitude/flowblade/commit/f5b5f2a4a8070e6cf76ee8aa97af32308ad6f1e6) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb node from 1.5.0-r.1 to 1.5.1-r.1

- Updated dependencies [[`f5b5f2a`](https://github.com/belgattitude/flowblade/commit/f5b5f2a4a8070e6cf76ee8aa97af32308ad6f1e6)]:
  - @flowblade/source-duckdb@0.20.1

## 0.8.2

### Patch Changes

- Updated dependencies [[`a3829ed`](https://github.com/belgattitude/flowblade/commit/a3829ed309881a4d501db2241a0bd7e74eb63790)]:
  - @flowblade/source-duckdb@0.20.0

## 0.8.1

### Patch Changes

- [#1018](https://github.com/belgattitude/flowblade/pull/1018) [`5889baa`](https://github.com/belgattitude/flowblade/commit/5889baa123a53dfd2a917ab4d70040726c32418b) Thanks [@belgattitude](https://github.com/belgattitude)! - Build with latest tsdown 0.21.1

- [#1018](https://github.com/belgattitude/flowblade/pull/1018) [`5889baa`](https://github.com/belgattitude/flowblade/commit/5889baa123a53dfd2a917ab4d70040726c32418b) Thanks [@belgattitude](https://github.com/belgattitude)! - Updated to duckdb 1.5.0

- Updated dependencies [[`5889baa`](https://github.com/belgattitude/flowblade/commit/5889baa123a53dfd2a917ab4d70040726c32418b), [`5889baa`](https://github.com/belgattitude/flowblade/commit/5889baa123a53dfd2a917ab4d70040726c32418b)]:
  - @flowblade/source-duckdb@0.19.0
  - @flowblade/sql-tag@0.3.2
  - @flowblade/core@0.2.26

## 0.8.0

### Minor Changes

- [#1010](https://github.com/belgattitude/flowblade/pull/1010) [`1417a54`](https://github.com/belgattitude/flowblade/commit/1417a545be43f704656906c884d748080704a2cb) Thanks [@belgattitude](https://github.com/belgattitude)! - Upgrade to duckdb 1.4.4-r.1

### Patch Changes

- Updated dependencies [[`1417a54`](https://github.com/belgattitude/flowblade/commit/1417a545be43f704656906c884d748080704a2cb)]:
  - @flowblade/source-duckdb@0.18.0

## 0.7.0

### Minor Changes

- [#1006](https://github.com/belgattitude/flowblade/pull/1006) [`8b605b9`](https://github.com/belgattitude/flowblade/commit/8b605b9bd1195c422ee9b1afa9b3c188b145c5fb) Thanks [@belgattitude](https://github.com/belgattitude)! - Expose DuckMemory helper

## 0.6.0

### Minor Changes

- [#1001](https://github.com/belgattitude/flowblade/pull/1001) [`1067e72`](https://github.com/belgattitude/flowblade/commit/1067e72ea26c4cc1e4268a160fbaee72fbb4b8b4) Thanks [@belgattitude](https://github.com/belgattitude)! - Rename rowsCount into totalRows in appended stats callback

- [#1001](https://github.com/belgattitude/flowblade/pull/1001) [`1067e72`](https://github.com/belgattitude/flowblade/commit/1067e72ea26c4cc1e4268a160fbaee72fbb4b8b4) Thanks [@belgattitude](https://github.com/belgattitude)! - Rename OnDataAppendedParams to OnDataAppendedStats

- [#1001](https://github.com/belgattitude/flowblade/pull/1001) [`1067e72`](https://github.com/belgattitude/flowblade/commit/1067e72ea26c4cc1e4268a160fbaee72fbb4b8b4) Thanks [@belgattitude](https://github.com/belgattitude)! - Export OnDataAppendedCb and OnDataAppendedParams types

### Patch Changes

- Updated dependencies [[`1067e72`](https://github.com/belgattitude/flowblade/commit/1067e72ea26c4cc1e4268a160fbaee72fbb4b8b4)]:
  - @flowblade/sql-tag@0.3.0
  - @flowblade/core@0.2.25
  - @flowblade/source-duckdb@0.17.3

## 0.5.0

### Minor Changes

- [#992](https://github.com/belgattitude/flowblade/pull/992) [`b907d5a`](https://github.com/belgattitude/flowblade/commit/b907d5ac3f76b41bd2ead570ffa40d4cfbf74ae3) Thanks [@belgattitude](https://github.com/belgattitude)! - Add statistics to OnDataAppended callback

## 0.4.0

### Minor Changes

- [#990](https://github.com/belgattitude/flowblade/pull/990) [`0dbc782`](https://github.com/belgattitude/flowblade/commit/0dbc782492fc5c637dd2071388cef071b283bb33) Thanks [@belgattitude](https://github.com/belgattitude)! - Add onDataAppended callbackand improve documentation

## 0.3.0

### Minor Changes

- [#986](https://github.com/belgattitude/flowblade/pull/986) [`bd06bef`](https://github.com/belgattitude/flowblade/commit/bd06befba52513723393188f3da7614890d7d560) Thanks [@belgattitude](https://github.com/belgattitude)! - Return createTableDDL to ease debugging

## 0.2.1

### Patch Changes

- [#984](https://github.com/belgattitude/flowblade/pull/984) [`f56bc3d`](https://github.com/belgattitude/flowblade/commit/f56bc3df11dbdee2b98aea1afc81e3fb16a04c15) Thanks [@belgattitude](https://github.com/belgattitude)! - Update duckdb neo to 1.4.3-r.3

- Updated dependencies [[`f56bc3d`](https://github.com/belgattitude/flowblade/commit/f56bc3df11dbdee2b98aea1afc81e3fb16a04c15)]:
  - @flowblade/source-duckdb@0.17.2

## 0.2.0

### Minor Changes

- [#982](https://github.com/belgattitude/flowblade/pull/982) [`e892dcb`](https://github.com/belgattitude/flowblade/commit/e892dcb42e6f54c8aa8bd8e39462ad9fe3a3e5bb) Thanks [@belgattitude](https://github.com/belgattitude)! - Include latest zod 3.4

## 0.1.0

### Minor Changes

- [#973](https://github.com/belgattitude/flowblade/pull/973) [`33c6eca`](https://github.com/belgattitude/flowblade/commit/33c6ecac7ea4b094ac27d55ea9a6704dbb5cf772) Thanks [@belgattitude](https://github.com/belgattitude)! - toTable now returns number of inserted rows and time in milliseconds

- [#973](https://github.com/belgattitude/flowblade/pull/973) [`33c6eca`](https://github.com/belgattitude/flowblade/commit/33c6ecac7ea4b094ac27d55ea9a6704dbb5cf772) Thanks [@belgattitude](https://github.com/belgattitude)! - Expose tableName, databaseName, schemaName from the Table object

- [#973](https://github.com/belgattitude/flowblade/pull/973) [`33c6eca`](https://github.com/belgattitude/flowblade/commit/33c6ecac7ea4b094ac27d55ea9a6704dbb5cf772) Thanks [@belgattitude](https://github.com/belgattitude)! - Rename getFullyQualifiedName into getFullName

### Patch Changes

- [#973](https://github.com/belgattitude/flowblade/pull/973) [`33c6eca`](https://github.com/belgattitude/flowblade/commit/33c6ecac7ea4b094ac27d55ea9a6704dbb5cf772) Thanks [@belgattitude](https://github.com/belgattitude)! - Test bigint types in e2e

## 0.0.6

### Patch Changes

- Updated dependencies [[`33641ee`](https://github.com/belgattitude/flowblade/commit/33641eea6b411d8e0b5650f4c3ddb28f3017a39a), [`d9403ae`](https://github.com/belgattitude/flowblade/commit/d9403ae24963728d7ecd8afe25e320c9a6eed074)]:
  - @flowblade/source-duckdb@0.17.0

## 0.0.5

### Patch Changes

- [`ffc7285`](https://github.com/belgattitude/flowblade/commit/ffc7285ba0addad8b1776d47e101fe42c1742d57) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to duckdb/node-api 1.4.3-r.2

- Updated dependencies [[`ffc7285`](https://github.com/belgattitude/flowblade/commit/ffc7285ba0addad8b1776d47e101fe42c1742d57), [`ffc7285`](https://github.com/belgattitude/flowblade/commit/ffc7285ba0addad8b1776d47e101fe42c1742d57)]:
  - @flowblade/sql-tag@0.2.0
  - @flowblade/source-duckdb@0.16.3
  - @flowblade/core@0.2.24

## 0.0.4

### Patch Changes

- [#964](https://github.com/belgattitude/flowblade/pull/964) [`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8) Thanks [@belgattitude](https://github.com/belgattitude)! - Replace tsup by tsdown to build packages

- [#964](https://github.com/belgattitude/flowblade/pull/964) [`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8) Thanks [@belgattitude](https://github.com/belgattitude)! - Add bun support tests (unit & e2e)

- Updated dependencies [[`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8), [`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8)]:
  - @flowblade/source-duckdb@0.16.2
  - @flowblade/sql-tag@0.1.18
  - @flowblade/core@0.2.24

## 0.0.3

### Patch Changes

- [#955](https://github.com/belgattitude/flowblade/pull/955) [`f545f3d`](https://github.com/belgattitude/flowblade/commit/f545f3da9a6af966c38516507acea8144257d470) Thanks [@belgattitude](https://github.com/belgattitude)! - Github oidc publish

## 0.0.2

### Patch Changes

- [#953](https://github.com/belgattitude/flowblade/pull/953) [`d9d0022`](https://github.com/belgattitude/flowblade/commit/d9d00225697deda176e86a7323e7f17e9229c0c7) Thanks [@belgattitude](https://github.com/belgattitude)! - Publish experimental sqlduck on npm

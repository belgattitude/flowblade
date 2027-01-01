# @flowblade/source-databricks-sql

## 0.8.0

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

## 0.7.0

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

## 0.6.1

### Patch Changes

- [#1693](https://github.com/belgattitude/flowblade/pull/1693) [`a0e5bac`](https://github.com/belgattitude/flowblade/commit/a0e5bac5964d83f5612d0a59fd6aedb789f6f80b) Thanks [@belgattitude](https://github.com/belgattitude)! - `ds.features.streaming` is `true`: the adapter has `stream()`
- Updated dependencies [[`a0e5bac`](https://github.com/belgattitude/flowblade/commit/a0e5bac5964d83f5612d0a59fd6aedb789f6f80b)]:
  - @flowblade/core@0.21.0

## 0.6.0

### Minor Changes

- [#1690](https://github.com/belgattitude/flowblade/pull/1690) [`68a6c1c`](https://github.com/belgattitude/flowblade/commit/68a6c1cb7634c5e82b717c5f44b2a26332a8c214) Thanks [@belgattitude](https://github.com/belgattitude)! - feat: `ds.features.streamCancellation` tells if the query of an aborted `stream()` can be stopped on the database
  
  Your own datasources must set it when they declare their `features`, see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md).

### Patch Changes

- Updated dependencies [[`68a6c1c`](https://github.com/belgattitude/flowblade/commit/68a6c1cb7634c5e82b717c5f44b2a26332a8c214)]:
  - @flowblade/core@0.20.0

## 0.5.2

### Patch Changes

- Updated dependencies [[`62f8846`](https://github.com/belgattitude/flowblade/commit/62f88464b364ac39d0dc09a3fdaf337a0325a2c5)]:
  - @flowblade/core@0.19.0

## 0.5.1

### Patch Changes

- [#1652](https://github.com/belgattitude/flowblade/pull/1652) [`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8) Thanks [@belgattitude](https://github.com/belgattitude)! - docs: the package homepage and the README links open the documentation website, `https://flowblade.pages.dev`
- Updated dependencies [[`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8), [`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8)]:
  - @flowblade/core@0.18.0
  - @flowblade/sql-tag@0.8.1

## 0.5.0

### Minor Changes

- [#1646](https://github.com/belgattitude/flowblade/pull/1646) [`d1162c9`](https://github.com/belgattitude/flowblade/commit/d1162c9e3c30405a6aa843d53c8a4c8747a69982) Thanks [@belgattitude](https://github.com/belgattitude)! - feat: `ds.features` tells what a datasource supports, according to its adapter and its database: transactions, savepoints, isolation levels, access mode, retry and cancellation of the queries, column model
  
  `supportsTransactions(ds)`, exported by `@flowblade/core`, gives access to the transactions of a generic `DatasourceInterface`.

### Patch Changes

- Updated dependencies [[`d1162c9`](https://github.com/belgattitude/flowblade/commit/d1162c9e3c30405a6aa843d53c8a4c8747a69982), [`d1162c9`](https://github.com/belgattitude/flowblade/commit/d1162c9e3c30405a6aa843d53c8a4c8747a69982)]:
  - @flowblade/core@0.17.0

## 0.4.0

### Minor Changes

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

## 0.3.2

### Patch Changes

- Updated dependencies [[`8170e97`](https://github.com/belgattitude/flowblade/commit/8170e9763ca01c937e5990091b902fda6a02a9ad)]:
  - @flowblade/sql-tag@0.8.0

## 0.3.1

### Patch Changes

- Updated dependencies [[`412bec1`](https://github.com/belgattitude/flowblade/commit/412bec158dac972fc2100756b85fc4ebf4b41624)]:
  - @flowblade/core@0.15.0

## 0.3.0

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

## 0.2.0

### Minor Changes

- [#1602](https://github.com/belgattitude/flowblade/pull/1602) [`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869) Thanks [@belgattitude](https://github.com/belgattitude)! - Raise the minimum supported Node.js version to 22.23 (`engines.node` is now `>=22.23.0`, it was `>=22.18.0`). Node 24 and 26 are unaffected. No API change.

### Patch Changes

- Updated dependencies [[`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869)]:
  - @flowblade/core@0.14.0
  - @flowblade/sql-tag@0.6.0

## 0.1.0

### Minor Changes

- [#1598](https://github.com/belgattitude/flowblade/pull/1598) [`795e08c`](https://github.com/belgattitude/flowblade/commit/795e08c83fe96aa0f45c856556785d19bfb0569d) Thanks [@belgattitude](https://github.com/belgattitude)! - New `@flowblade/source-databricks-sql` package: a Databricks SQL datasource built on `@databricks/sql`. Run statements from the `sql` tag (values are sent as positional parameters), get a `QResult` (`query`, `queryOne`) or throw (`queryOrThrow`, `queryOneOrThrow`), stream rows by chunks, and cancel running statements with an `AbortSignal`. Transactions aren't supported by the driver.

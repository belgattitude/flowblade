# @flowblade/source-bun-sql

## 0.3.0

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

## 0.2.0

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
  - @flowblade/sql-tag@0.9.0

## 0.1.0

### Minor Changes

- [#1693](https://github.com/belgattitude/flowblade/pull/1693) [`a0e5bac`](https://github.com/belgattitude/flowblade/commit/a0e5bac5964d83f5612d0a59fd6aedb789f6f80b) Thanks [@belgattitude](https://github.com/belgattitude)! - New `@flowblade/source-bun-sql` package: a datasource on [`Bun.sql`](https://bun.com/docs/runtime/sql), the SQL client built into Bun, for Postgres and SQLite in memory
  
  ```typescript
  import { BunSqlDatasource, sql } from "@flowblade/source-bun-sql";
  import { SQL } from "bun";
  
  const ds = new BunSqlDatasource({
    connection: new SQL(process.env.DATABASE_URL!),
  });
  const { data, error, meta } = await ds.query(
    sql<{ id: number }>`SELECT id FROM product WHERE brand = ${brand}`
  );
  ```
  
  It has the queries, transactions, savepoints, retries and timeouts of the other datasources, and `meta.columnModel` on Postgres. It needs Bun 1.5 or newer.
  
  Experimental: the API may change in a minor release, until `Bun.sql` can read a result in parts ([oven-sh/bun#51421](https://github.com/oven-sh/bun/issues/51421), [oven-sh/bun#17181](https://github.com/oven-sh/bun/issues/17181)). `stream()` throws until then.

### Patch Changes

- Updated dependencies [[`a0e5bac`](https://github.com/belgattitude/flowblade/commit/a0e5bac5964d83f5612d0a59fd6aedb789f6f80b)]:
  - @flowblade/core@0.21.0

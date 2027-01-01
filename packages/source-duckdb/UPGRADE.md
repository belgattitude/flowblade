# Upgrade guide: @flowblade/source-duckdb

Breaking changes and how to migrate, by version. See the [CHANGELOG](./CHANGELOG.md) for all changes.

## 0.49.0

### The deprecated APIs of core are removed

`maxRetries` and `delayMs` of `retry`, and `QResult.getOrThrow()` are removed. **Migrate**: see the [core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#the-deprecated-apis-are-removed).

## 0.48.0

### New import path for the connections

`DuckdbConnectionManager`, and the functions working on a DuckDB connection, are now in `@flowblade/source-duckdb/connection`:

```diff
- import { DuckdbConnectionManager, DuckdbDatasource } from "@flowblade/source-duckdb";
+ import { DuckdbDatasource } from "@flowblade/source-duckdb";
+ import { DuckdbConnectionManager } from "@flowblade/source-duckdb/connection";
```

**Migrate**: import these from `@flowblade/source-duckdb/connection`:

- `DuckdbConnectionManager`, `DuckdbConnectionManagerParams`, `DuckdbManagerClosedError` and `DuckdbQueueFullError`
- `withConnectionLock`, `runOnConnection`, `isInConnectionTransaction`, `getConnectionLifecycle` and `DuckdbConnectionLifecycle`

Everything else stays in `@flowblade/source-duckdb`, also `DuckdbAcquireTimeoutError` and `DuckdbIdleTimeoutError`.

## 0.44.0

### `idleTimeoutMs` is 10 minutes by default

It was 2 hours. A connection kept for 10 minutes without running a query or reading a row is now given back, and its stream, transaction or callback fails with `ABORTED` and a `DuckdbIdleTimeoutError` as `cause`. A running query is never stopped, however long it takes.

**Migrate**: nothing to do, unless your code can wait this long between two queries or two rows. Then raise `idleTimeoutMs` in the constructor of the `DuckdbDatasource` or of the `DuckdbConnectionManager`.

## 0.42.0

### New `retry` options

`maxAttempts`, `baseDelayMs`, `maxDelayMs` and `shouldRetry` replace `maxRetries` and `delayMs`, which still work but are deprecated. The default delay between two attempts changes. See the [core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#new-retry-options).

`acquireTimeoutMs`, `idleTimeoutMs`, `closeGracePeriodMs` and `gracePeriodMs` must be numbers: a string such as `"30"` was accepted, it now throws a `RangeError`.

## 0.40.0

### Error codes

- Two connections writing the same rows: the query now fails with `QUERY_CONFLICT` instead of `QUERY_FAILED`. See the [core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#new-query_conflict-error-code) for what to change.
- The waits now have a limit, they had none. **Migrate**: raise them in the constructor of the datasource (or of the `DuckdbConnectionManager`) if they are too short for you, `Infinity` disables them.

| Option | Default | Error |
| --- | --- | --- |
| `acquireTimeoutMs` | `30_000` (30 seconds) | `QUERY_FAILED`, or `TRANSACTION_FAILED` for a transaction, with a `DuckdbAcquireTimeoutError` as `cause`: the connection is still used by a transaction, a stream or `withConnectionLock()`. With a single connection, a running query is always waited for; a `DuckdbConnectionManager` always fails after this time |
| `idleTimeoutMs` | `7_200_000` (2 hours) | `ABORTED`, with a `DuckdbIdleTimeoutError` as `cause`: a stream, a transaction or `withConnectionLock()` kept the connection without using it |

## 0.39.0

### `@flowblade/sql-tag` doesn't use `sql-template-tag` any more

Queries written with the `sql` tag don't change, and a plain `{ text, values }` object is still accepted. Upgrade the Flowblade packages together, and check the [sql-tag upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/sql-tag/UPGRADE.md#070) if your code serializes a query, changes its `values` or mixes it with `sql-template-tag`.

## 0.35.0

### More specific error types

> **Note**: no runtime behavior changes. The datasource methods expose more specific result error types; see the [core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#0100) for the full examples and type definitions.

`query()` now returns `QueryQError`, `queryOne()` returns `QueryOneQError`, and `transaction()` returns `TransactionQError`. This improves narrowing for `ABORTED`, `TOO_MANY_RESULTS`, and `DOMAIN_ROLLBACK` when checking `error.code`. The broad `QError` type and runtime error behavior are unchanged. `AbortedQError.cause` is the signal's reason and remains `unknown`, since an `AbortSignal` can be aborted with any JavaScript value.

```typescript
const { error } = await ds.query(query, { signal });
if (error?.code === "ABORTED") {
  console.log(error.cause); // the original signal reason
}

const result = await ds.transaction(async (tx) => {
  await tx.queryOrThrow(query);
});
if (result.error?.code === "DOMAIN_ROLLBACK") {
  console.log(result.error.reason, result.error.details);
}
```

Most application code requires no changes because the result type is inferred. Update explicit result annotations and any custom datasource implementations to use `QueryQError`, `QueryOneQError`, and `TransactionQError`. Expected business rejections should throw `QErrors.DomainRollback`; see the core guide for subclassing and `instanceof` handling.

## 0.34.0

### DuckDB 1.x is no longer supported

The `@duckdb/node-api` peer dependency is now `^2.0.0-r.1` (was `^1.5.6-r.1 || ^2.0.0-r.1`).

**Migrate**: upgrade `@duckdb/node-api` to 2.x (ie: `pnpm add @duckdb/node-api@^2.0.0-r.1`). Error messages changed in DuckDB 2.0 (ie: "Resource In Use Error:" rather than "Binder Error:" for an already attached database file), check code matching on them.

## 0.33.1

> **Note**: no breaking change.

`QResult.getOrThrow()` is deprecated in `@flowblade/core` 0.8.0, use `queryOrThrow()` / `queryOneOrThrow()` instead:

```typescript
// Before
const row = (await ds.queryOne(query)).getOrThrow();
// After: defaultValue: null keeps returning null when there's no row
const { data: row } = await ds.queryOneOrThrow(query, { defaultValue: null });
```

See the [@flowblade/core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#080).

## 0.33.0

> **Note**: this release contains small breaking changes, listed below. They mostly affect code matching error messages or comparing serialized errors.

`QResult` changes from `@flowblade/core` 0.7.0 apply too: required `QError.code`, `getOrThrow()` throwing `QErrors`, `isError()` as a method, single row data and discriminated union. See the [@flowblade/core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#070).

### Error results have a `code`

`query()` errors now have a `code`: `"QUERY_FAILED"` (the DuckDB error as `cause`, as before) or `"ABORTED"` (the abort reason as `cause`, as before).

**Migrate**: strict comparisons of `result.error` or `result.toJsonifiable()` (ie: snapshots, `toStrictEqual()`) need the `code`. To detect aborted queries, prefer `error.code === "ABORTED"` over inspecting the `cause`.

### Throwing methods throw `QErrors`

| Method | Before | After |
| --- | --- | --- |
| `queryOrThrow()`, query failure | `Error("Query failed: <message>")` | `QErrors.QueryFailed`, same message |
| `queryOrThrow()`, aborted | `Error("Query failed: <message>")` | `QErrors.Aborted("Query aborted: <message>")` |
| `stream()`, query failure | `Error("<message>")` | `QErrors.QueryFailed("Query failed: <message>")` |
| `stream()`, aborted | `Error("<message>")` | `QErrors.Aborted("Query aborted: <message>")` |

They all extend `Error` and keep the same `cause` (the DuckDB error, or the abort reason when aborted). They carry a suggested http `statusCode`: 500 for `QueryFailed`, 504 for an aborted query on timeout and 499 otherwise.

**Migrate**: code matching the thrown message must account for the new prefixes. Prefer `instanceof`:

```typescript
import { QErrors } from "@flowblade/source-duckdb";

try {
  for await (const row of ds.stream(query, { signal })) {
    // ...
  }
} catch (e) {
  if (e instanceof QErrors.Aborted) {
    // e.cause is the abort reason, ie: a TimeoutError (e.statusCode === 504)
  } else if (e instanceof QErrors.QueryFailed) {
    // e.cause is the DuckDB error
  }
  throw e;
}
```

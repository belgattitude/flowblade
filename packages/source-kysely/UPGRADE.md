# Upgrade guide: @flowblade/source-kysely

Breaking changes and how to migrate, by version. See the [CHANGELOG](./CHANGELOG.md) for all changes.

## 1.20.0

### The deprecated APIs of core are removed

`maxRetries` and `delayMs` of `retry`, and `QResult.getOrThrow()` are removed. **Migrate**: see the [core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#the-deprecated-apis-are-removed).

## 1.19.0

### `tx` is refused in the callback of a savepoint

Undoing a savepoint also undid the queries that the transaction ran next to it, without an error. A savepoint now runs alone in its transaction:

- In its callback, a query of `tx` fails with "The savepoint of this callback is still open", and the transaction can't be committed. **Migrate**: use the datasource given to the callback.
- Elsewhere, the other queries and savepoints of `tx` wait for its end. `Promise.all()` of several savepoints runs them one after the other. **Migrate**: in the callback, don't wait for a query of `tx` started outside, they would wait for each other.

```diff
  await tx.savepoint(async (sp) => {
-   await tx.queryOrThrow(query);
+   await sp.queryOrThrow(query);
  });
```

The transaction also waits for the savepoints that aren't awaited before its commit: one that never ends now blocks it, unless its `signal` aborts.

### The values of a JDBC connection string aren't decoded anymore

`TediousConnUtils.fromJdbcDsn()` now uses the values as they are written. A password with `@`, `&`, `=` or `%` failed or was cut before.

**Migrate**: only if you encoded a value to avoid this, write the real one:

```diff
- sqlserver://localhost:1433;database=db;user=sa;password=a%40b
+ sqlserver://localhost:1433;database=db;user=sa;password=a@b
```

## 1.17.0

### Column model of the results

`meta.columnModel` is now set on SQL Server with `createKyselyMssqlDialect()`, and on Postgres and MySQL when you wrap the pool with `withColumnModel()`. It is part of `JSON.stringify(meta)`: set `includeColumns: false` in `defaultOptions.query` to keep the previous output. See [the documentation](https://flowblade.pages.dev/docs/core/column-model#kysely-withcolumnmodel).

## 1.16.0

### New `retry` options

`maxAttempts`, `baseDelayMs`, `maxDelayMs` and `shouldRetry` replace `maxRetries` and `delayMs`, which still work but are deprecated. The default delay between two attempts changes. See the [core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#new-retry-options).

## 1.15.0

### Kysely 0.28 is no longer supported

The `kysely` peer dependency is now `^0.29.7`: with the previous versions, a transaction whose `begin` or `rollback` fails never gives its connection back to the pool. Update it first:

```bash
pnpm add kysely@^0.29.7
```

Kysely 0.29 has its own breaking changes, see the [Kysely releases](https://github.com/kysely-org/kysely/releases).

### `QUERY_CONFLICT` error code

A deadlock or a serialization failure outside of a transaction is now a `QUERY_CONFLICT` instead of a `QUERY_FAILED`. See the [core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#new-query_conflict-error-code) for what to change.

## 1.13.0

### More specific error types

> **Note**: no runtime behavior changes. The datasource methods expose more specific result error types; see the [core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#0100) for the full examples and type definitions.

`query()` now returns `QueryQError`, `queryOne()` returns `QueryOneQError`, and `transaction()` returns `TransactionQError`. This improves narrowing for `ABORTED`, `TOO_MANY_RESULTS`, and `DOMAIN_ROLLBACK` when checking `error.code`. The broad `QError` type and runtime error behavior are unchanged.

```typescript
const { error } = await ds.query(query, { signal });
if (error?.code === "ABORTED") {
  // error.cause is the original AbortSignal.reason (unknown).
  console.log(error.cause);
}

const result = await ds.transaction(async (tx) => {
  await tx.queryOrThrow(query);
});
if (result.error?.code === "DOMAIN_ROLLBACK") {
  console.log(result.error.reason, result.error.details);
}
```

Most application code requires no changes because the result type is inferred. Update explicit result annotations and any custom datasource implementations to use `QueryQError`, `QueryOneQError`, and `TransactionQError`. Expected business rejections should throw `QErrors.DomainRollback`; see the core guide for subclassing and `instanceof` handling.

## 1.11.1

> **Note**: no breaking change.

`QResult.getOrThrow()` is deprecated in `@flowblade/core` 0.8.0, use `queryOrThrow()` / `queryOneOrThrow()` instead:

```typescript
// Before
const row = (await ds.queryOne(query)).getOrThrow();
// After: defaultValue: null keeps returning null when there's no row
const { data: row } = await ds.queryOneOrThrow(query, { defaultValue: null });
```

See the [@flowblade/core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#080).

## 1.11.0

> **Note**: this minor release contains small breaking changes, listed below. They mostly affect code matching error messages, comparing serialized errors or building results by hand. Review them before upgrading, even though the major version is unchanged.

`QResult` changes from `@flowblade/core` 0.7.0 apply too: required `QError.code`, `getOrThrow()` throwing `QErrors`, `isError()` as a method, single row data and discriminated union. See the [@flowblade/core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#070).

### Error results have a `code`

`query()` errors now have a `code`:

- `"QUERY_FAILED"`: the driver error as `cause`, as before.
- `"ABORTED"`: the query was aborted with its `signal`. The `cause` is now the abort reason (`signal.reason`, ie: a TimeoutError), whatever the dialect threw. It used to be the dialect error.

**Migrate**: strict comparisons of `result.error` or `result.toJsonifiable()` (ie: snapshots, `toStrictEqual()`) need the `code`. To detect aborted queries, use `error.code === "ABORTED"` rather than inspecting the `cause`.

### Throwing methods throw `QErrors`

| Method | Before | After |
| --- | --- | --- |
| `queryOrThrow()`, query failure | `Error("Query failed: <message>")` | `QErrors.QueryFailed`, same message |
| `queryOrThrow()`, aborted | `Error("Query failed: <message>")`, dialect error as `cause` | `QErrors.Aborted("Query aborted: <message>")`, abort reason as `cause` |
| `stream()`, query failure | `Error("<message>")` | `QErrors.QueryFailed("Query failed: <message>")` |
| `stream()`, aborted | `Error("<message>")`, dialect error as `cause` | `QErrors.Aborted("Query aborted: <message>")`, abort reason as `cause` |

They all extend `Error`. They carry a suggested http `statusCode`: 500 for `QueryFailed`, 504 for an aborted query on timeout and 499 otherwise. Streaming a raw `sql` query still throws a plain `Error` (usage error).

**Migrate**: code matching the thrown message must account for the new prefixes. Prefer `instanceof`:

```typescript
import { QErrors } from "@flowblade/source-kysely";

try {
  const { data } = await ds.queryOrThrow(query, { signal });
} catch (e) {
  if (e instanceof QErrors.Aborted) {
    // e.cause is the abort reason, ie: a TimeoutError (e.statusCode === 504)
  } else if (e instanceof QErrors.QueryFailed) {
    // e.cause is the driver error, ie: a tedious RequestError
  }
  throw e;
}
```

### Deprecated `inflightQueryAbortStrategy` param

The datasource `inflightQueryAbortStrategy` param moved to `defaultOptions.query`, next to the other per-method defaults. The old param still works (`defaultOptions` wins when both are set) and will be removed in a next major.

```typescript
// Before
new KyselyDatasource({
  connection: db,
  inflightQueryAbortStrategy: "cancel query",
});
// After
new KyselyDatasource({
  connection: db,
  defaultOptions: { query: { inflightQueryAbortStrategy: "cancel query" } },
});
```

The per query `inflightQueryAbortStrategy` option is unchanged.

# Upgrade guide: @flowblade/core

Breaking changes and how to migrate, by version. See the [CHANGELOG](./CHANGELOG.md) for all changes.

## 0.23.0

### The deprecated APIs are removed

| Removed | Use instead |
| --- | --- |
| `retry: { maxRetries: 3 }` | `retry: { maxAttempts: 4 }`, the first attempt is counted |
| `retry: { delayMs }` | `baseDelayMs` and `maxDelayMs`: the delay is always random. Alone, `delayMs` didn't enable the retries, `baseDelayMs` does: see below |
| `createExponentialBackoff()`, `ExponentialBackoffOptions`, `BackoffJitter` | `baseDelayMs` and `maxDelayMs` |
| `TransactionRetryOptions` | `DatasourceRetryOptions` |
| `result.getOrThrow()` | `ds.queryOrThrow()` or `ds.queryOneOrThrow()`, see [how to migrate](#qresultgetorthrow-is-deprecated) |
| `columns` of a SQL span and of `createSqlSpan()`, `QMetaSqlColumn` | `meta.columnModel` |
| `new QMeta({ cm })` | `new QMeta({ columnModel })` |

**Migrate**: TypeScript reports each of them. In JavaScript, search for `maxRetries` and `delayMs`: they are now ignored without an error, and a `retry` object with only them enables up to 4 attempts. Replace `retry: { maxRetries: 0 }` with `retry: { maxAttempts: 1 }`, also in `defaultOptions`: `retry: false` there would let a call with `retry: true` run 4 attempts.

A `retry: { delayMs }` with no other retry option on the call or in `defaultOptions` made a single attempt: add `maxAttempts: 1` next to `baseDelayMs` to keep it. When the other side enabled the retries (ie: a call with `retry: true`, or `defaultOptions` with `maxRetries`), they ran: don't add `maxAttempts: 1`, which would turn them off. For a `delayMs` alone in `defaultOptions`, `baseDelayMs` there enables the retries for every call: add `maxAttempts: 1` to the default and `retry: { maxAttempts: 4 }` to the calls that had `retry: true`.

## 0.22.0

### In a browser, ES2024 is required

Core uses `Promise.withResolvers()`. It requires Chrome or Edge 119, Firefox 121, Safari 17.4 (also on iOS) or Opera 105. **Migrate**: only to support older browsers, add a polyfill, ie: `core-js/actual/promise/with-resolvers`. Nothing changes on Node.js, Bun and Deno.

### A savepoint runs alone in its transaction

See the upgrade guide of your adapter: [Kysely](https://github.com/belgattitude/flowblade/blob/main/packages/source-kysely/UPGRADE.md), [Knex](https://github.com/belgattitude/flowblade/blob/main/packages/source-knex/UPGRADE.md).

**Migrate**: only for your own datasources with `runSavepoint()`. Call `context.acquireTurn(signal)` before each query of the transaction, and the function it returns once the query has ended. Without it, a savepoint can still undo a query that runs next to it. Give the `signal` of the transaction to `runSavepoint()` too.

## 0.21.0

### New `streaming` feature

`ds.features` has a new `streaming`: whether the datasource has `stream()`. **Migrate**: only for your own datasources that declare their `features`, add it. Set `false` when `stream()` throws.

```typescript
get features(): DatasourceFeatures {
  return {
    // ...
    streaming: true,
  };
}
```

## 0.20.0

### New `streamCancellation` feature

`ds.features` has a new `streamCancellation`: whether the query of an aborted `stream()` can be stopped on the database. **Migrate**: only for your own datasources that declare their `features`, add it.

```typescript
get features(): DatasourceFeatures {
  return {
    // ...
    streamCancellation: false,
  };
}
```

## 0.19.0

### A `baseDelayMs` longer than `maxDelayMs` is refused

`maxDelayMs` limits all the delays of `retry`, so a longer `baseDelayMs` did nothing. It now throws a `RangeError`, when both are set in the same options, or when `baseDelayMs` is longer than the default limit of 5 seconds. **Migrate**: raise `maxDelayMs`.

## 0.18.0

### `precision` and `scale` of a decimal column are optional

A Postgres `numeric` without a size has none. The `precision` and `scale` of a `decimal` column type are now `number | undefined`: check them before you use them.

```typescript
const type = meta.columnModel?.getColumn("price")?.type;
if (type?.kind === "decimal") {
  format(value, { digits: type.scale ?? 2 });
}
```

## 0.17.0

### New `retry` options

The `retry` option of the transactions, and now of the queries, has new fields. The previous ones still work, but are deprecated.

| Before | After |
| --- | --- |
| `maxRetries: 3` | `maxAttempts: 4`, the first attempt is counted |
| `delayMs: createExponentialBackoff({ initialDelayMs: 100, maxDelayMs: 2000 })` | `baseDelayMs: 100, maxDelayMs: 2000` |
| `delayMs: 100`, or your own function | `baseDelayMs` and `maxDelayMs`: the delay is always random |

- The default delay changes: 0-250ms, 0-500ms, 0-1s... up to 5 seconds. It was 25-50ms, 50-100ms, 100-200ms... up to 1 second. **Migrate**: `{ baseDelayMs: 50, maxDelayMs: 1000 }` is the closest to the previous one.
- `retry: true`, or `{}`, enables the retries with 4 attempts. `retry: false` disables them for a call.
- An invalid default `retry` option now throws a `RangeError` in the constructor of the datasource. Before, each call returned an error.
- `TransactionRetryOptions` is replaced by `DatasourceRetryOptions`, and its `maxRetries` is now optional.
- The message of the log of a retry is now `Transaction "{transactionName}" failed, retry {retry} in {delayMs}ms: {errorMessage}`.

## 0.16.0

### New `QUERY_CONFLICT` error code

A query run outside of a transaction that fails because of a concurrent write now has its own code: a deadlock or a serialization failure (Kysely, Knex), or two connections writing the same rows (DuckDB). It was a `QUERY_FAILED`. The query can be run again.

|  | Before | After |
| --- | --- | --- |
| `error.code` | `"QUERY_FAILED"` | `"QUERY_CONFLICT"` |
| Thrown by `queryOrThrow()`, `queryOneOrThrow()` and `stream()` | `QErrors.QueryFailed` | `QErrors.QueryConflict`, not an `instanceof QErrors.QueryFailed` |
| `message` of the thrown error | `Query failed: ...` | `Query conflict: ...` |
| `statusCode` | 500 | 409 |

The driver error is still the `cause`. The other failures don't change, and a transaction still reports `TRANSACTION_CONFLICT`.

**Migrate**: handle the new code where you check for `QUERY_FAILED` or `QErrors.QueryFailed`. An exhaustive `switch` over `error.code` doesn't compile until it has a case for it.

```typescript
// Before
if (error?.code === "QUERY_FAILED") {
  reportFailure(error);
}

// After
if (error?.code === "QUERY_FAILED" || error?.code === "QUERY_CONFLICT") {
  reportFailure(error);
}
```

## 0.10.0

> **Note**: `DomainRollback` now accepts an options bag as its second constructor parameter. Transaction errors returned by `transaction()` are now `Error` instances. Query and transaction result types are more specific, and expected domain rollbacks have dedicated error classes.

### Transaction domain rollbacks and narrowed transaction errors

Throw `QErrors.DomainRollback` from a transaction callback when a business rejection should roll back the transaction. `transaction()` reports `DOMAIN_ROLLBACK`; `transactionOrThrow()` rethrows that same error instance. The result type is now `TransactionQError`, a discriminated union: check `error.code` before reading domain-only fields.

`QErrors.DomainRollback` now follows the native `Error` constructor convention: pass an options object as the second argument. Move any positional `details` into `options.details`; use `options.cause` to retain an underlying error.

```typescript
// Before
new QErrors.DomainRollback("OUT_OF_STOCK", { productId: 7 });

// After
new QErrors.DomainRollback("OUT_OF_STOCK", {
  details: { productId: 7 },
  cause: validationError,
});
```

The `error` returned by `transaction()` is now an instance of its matching error class: `QErrors.RolledBack`, `QErrors.TransactionDomainRollback`, `QErrors.TransactionFailed`, `QErrors.TransactionConflict`, or `QErrors.Aborted`. `QErrors.TransactionDomainRollback` extends `QErrors.DomainRollback`, and its `cause` is the original domain error. `QResult.toJsonifiable()` keeps the QError fields and message while omitting the runtime-only cause and Error metadata.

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

const { data, error } = await ds.transaction(async (tx) => {
  const { data: order } = await tx.queryOneOrThrow(createOrder);
  if (order.stock < 1) {
    throw new OutOfStockError(order.id);
  }
  await tx.queryOrThrow(decrementStock(order.id));
  return order.id;
});

if (error?.code === "DOMAIN_ROLLBACK") {
  console.log(error.reason, error.details);
  if (error.cause instanceof OutOfStockError) {
    console.log(error.cause.productId);
  }
} else if (error) {
  // Other transaction failures: ROLLED_BACK, TRANSACTION_FAILED,
  // TRANSACTION_CONFLICT, or ABORTED.
  throw error.cause;
} else {
  console.log(data); // committed
}
```

For exception-style handling, `transactionOrThrow()` rethrows the same custom instance, so `instanceof OutOfStockError` works when both sides use the same subclass constructor:

```typescript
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

Across duplicate package copies or realms, check `error instanceof QErrors.DomainRollback` instead. Flowblade brands that base class across copies; custom subclass constructors are not shared automatically.

`details` should be serializable if it crosses a process boundary. In `transaction()` results, `cause` is runtime-only and may be absent after serialization; use `reason` and `details` for portable handling.

### Query errors narrow by operation and code

The broad `QError` shape remains available for generic code. Datasource `query()` and `queryOne()` now return `QueryQError` and `QueryOneQError`, respectively. This lets TypeScript narrow the error variant by `code`. `AbortedQError.cause` is `unknown`, matching `AbortSignal.reason`, which may be any JavaScript value. `QResult.map()` preserves its input errors and adds `MapFailedQError`.

```typescript
const { error } = await ds.query(query, { signal });
if (error?.code === "ABORTED") {
  // error is AbortedQError; cause may be a DOMException, Error, string, etc.
  console.log(error.cause);
}

const one = await ds.queryOne(query, { signal });
if (one.error?.code === "TOO_MANY_RESULTS") {
  console.log(one.error.cause);
}
```

Most callers need no changes: inferred results now provide better narrowing, and `QError` itself remains unchanged. Update explicit method-result types and custom datasource implementations to use `QueryQError` for `query()`, `QueryOneQError` for `queryOne()`, and `TransactionQError` for `transaction()`. When writing generic code that intentionally accepts any Flowblade error, continue to use `QError`.

## 0.8.0

> **Note**: no breaking change, `QResult.getOrThrow()` is deprecated and will be removed in a future release.

### `QResult.getOrThrow()` is deprecated

Use the datasource throwing methods instead: by default they throw the same errors (`QErrors.QueryFailed`, `QErrors.Aborted`, `QErrors.TooManyResults`) and they also apply the datasource `defaultOptions` error factories (see the warning below).

**Migrate**:

```typescript
// Before
const rows = (await ds.query(query)).getOrThrow();
const row = (await ds.queryOne(query)).getOrThrow();

// After
const { data: rows } = await ds.queryOrThrow(query);
// 👇 defaultValue: null keeps returning null when there's no row,
//    without it a QErrors.NoResult is thrown
const { data: row } = await ds.queryOneOrThrow(query, { defaultValue: null });
```

Error factories move to the throwing methods options, `onError` / `onTooManyResults` keep the same signature:

```typescript
// Before
const row = (await ds.queryOne(query)).getOrThrow({
  onError: ({ error }) => new HttpInternalServerError({ cause: error }),
});
// After
const { data: row } = await ds.queryOneOrThrow(query, {
  defaultValue: null,
  onError: ({ error }) => new HttpInternalServerError({ cause: error }),
});
```

> **Warning**: `getOrThrow()` ignored the datasource `defaultOptions`, the throwing methods apply them. If your datasource sets `defaultOptions.queryOrThrow` / `defaultOptions.queryOneOrThrow` factories, the migrated calls throw your factories errors instead of `QErrors.QueryFailed`, `QErrors.Aborted` or `QErrors.TooManyResults` (ie: `instanceof QErrors.*` checks, `toThrow()` assertions). To keep the previous errors, return the default error from the factories:
>
> ```typescript
> const { data: row } = await ds.queryOneOrThrow(query, {
>   defaultValue: null,
>   onError: ({ error }) => error,
>   onTooManyResults: ({ error }) => error,
> });
> ```

The function form (`getOrThrow((qError) => new Error(qError.message))`) has no direct equivalent. `onError` receives the `qError` of the query failures, but `queryOneOrThrow()` sends a result with more than one row to `onTooManyResults`, which receives no `qError`. To pass every `qError` to the same function, check the result:

```typescript
const { data, error } = await ds.queryOne(query);
if (error !== undefined) {
  throw new Error(error.message);
}
```

For other results (ie: after `map()`, or built by hand), check `error` / `isError()` before accessing `data`.

**Custom datasources**: use the new `getDataOrThrow()` from `@flowblade/core/datasource` to implement `queryOrThrow()`.

```typescript
// Before
return { data: result.getOrThrow({ onError }), meta: result.meta };
// After
import { getDataOrThrow } from "@flowblade/core/datasource";
return { data: getDataOrThrow(result, { onError }), meta: result.meta };
```

## 0.7.0

> **Note**: this release contains small breaking changes, listed below. They mostly affect custom datasources, code matching error messages and results built by hand.

### Datasource helpers moved to `@flowblade/core/datasource`

The helpers to implement a datasource are no longer exported from `@flowblade/core`: `createQResultSuccess()`, `createQResultError()` and `createSqlSpan()`. The new `toOneRowQResult()` and `getOneRowOrThrow()` (to implement `queryOne()` / `queryOneOrThrow()`) are exported there too.

**Migrate**: import them from `@flowblade/core/datasource` (ie: custom datasources, tests building results by hand).

```typescript
// Before
import { createQResultError, QMeta } from "@flowblade/core";
// After
import { QMeta } from "@flowblade/core";
import { createQResultError } from "@flowblade/core/datasource";
```

### `QError.code` is required

Every `QError` now has a `code`, so errors can be handled with a `switch`:

| Code | Meaning | `cause` |
| --- | --- | --- |
| `QUERY_FAILED` | the query failed | the driver error |
| `ABORTED` | the query was aborted with its `signal` | the abort reason (ie: a TimeoutError) |
| `TOO_MANY_RESULTS` | `queryOne()` got more than one row | a `QErrors.TooManyResults` |
| `MAP_FAILED` | the `QResult.map()` transform threw | the thrown error |

**Migrate**: QErrors built by hand (ie: tests, custom datasources, `createQResultError()`) must set a `code`.

```typescript
// Before
createQResultError({ message: "Failed", cause: error }, meta);
// After
createQResultError(
  { message: "Failed", code: "QUERY_FAILED", cause: error },
  meta
);
```

`QResult.toJsonifiable()` includes the `code`: strict comparisons of the serialized error (ie: snapshots, `toStrictEqual()`) need it too.

### `QResult.getOrThrow()` throws `QErrors`

Without a custom error function, `getOrThrow()` used to throw a plain `Error` with the QError message. It now throws, depending on the `code`:

| Code | Thrown error | Message |
| --- | --- | --- |
| `QUERY_FAILED` | `QErrors.QueryFailed` (`statusCode` 500) | `"Query failed: <message>"` |
| `ABORTED` | `QErrors.Aborted` (`statusCode` 504 on timeout, 499 otherwise) | `"Query aborted: <message>"` |
| `TOO_MANY_RESULTS` | the `QErrors.TooManyResults` cause itself | unchanged |
| `MAP_FAILED` | a plain `Error` (as before) | unchanged |

They all extend `Error` and keep the original `cause`.

**Migrate**: code matching the thrown message must account for the `"Query failed: "` / `"Query aborted: "` prefixes. Prefer `instanceof`:

```typescript
import { QErrors } from "@flowblade/core";

try {
  result.getOrThrow();
} catch (e) {
  // Before: e.message === "Table not found"
  if (e instanceof QErrors.QueryFailed) {
    // e.message === "Query failed: Table not found", e.cause is the driver error
  }
}
```

### `QResult.isError()` is a method

`isOk()` and `isError()` are now type guards narrowing `data` and `error`, like checking `error`. To support it, `isError` changed from an arrow function property to a method, like `isOk()`.

**Migrate**: only unbound uses are affected, ie: `const { isError } = result; isError()` or passing `result.isError` as a callback. Call it on the result instead: `result.isError()`.

### `QResult` data can be a single row

`QResult` data was always an array of rows. It now holds the rows (`query()`: `QResult<Row[]>`) or a single row or null (`queryOne()`: `QResult<Row | null>`).

**Migrate**: generic code constrained to arrays must widen the constraint to accept both shapes. `query()` results are unchanged.

```typescript
// Before
const toJson = <T extends QResult<unknown[], QError>>(result: T) => {};
// After
const toJson = <T extends QResult<unknown, QError>>(result: T) => {};
```

### `QResult` is a discriminated union

Checking `error` narrows `data`, even after destructuring. As a consequence, `QResult.map()` returns `QResult<TMappedRow[], TError | QError>` instead of `QResult<TMappedRow[] | undefined, TError | undefined>`.

**Migrate**: explicit type annotations of `map()` results must be updated. Code checking `data` for undefined after checking `error` keeps working, the check is just no longer needed.

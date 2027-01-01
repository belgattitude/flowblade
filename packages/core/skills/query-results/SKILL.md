---
name: query-results
description: >
  Use when handling the result of a query of any flowblade datasource (Kysely, Knex, DuckDB, Databricks SQL, Bun.sql): choosing between query, queryOrThrow, queryOne, queryOneOrThrow and stream, checking error.code, catching QErrors, mapping an error to an HTTP status, timeout, AbortSignal, retry after a deadlock, withDbRetry, meta (timings, SQL, affected rows), QResult.map or toJsonifiable. For several writes that must succeed together, use transactions. To create the datasource, use the skill of its package.
license: MIT
metadata:
  purpose: "Run a query on any datasource and handle its data, errors, timeout and retries."
  type: core
  library: "@flowblade/core"
sources:
  - belgattitude/flowblade:docs/content/docs/core/results-and-errors.mdx
  - belgattitude/flowblade:docs/content/docs/core/datasource-contract.mdx
  - belgattitude/flowblade:docs/content/docs/core/retries.mdx
  - belgattitude/flowblade:docs/content/docs/core/metadata.mdx
  - belgattitude/flowblade:packages/core/src/query-result/**
  - belgattitude/flowblade:packages/core/src/errors/**
---

# Handle the results of a datasource

All the flowblade datasources have the same methods and return the same results. Only the query you give them changes: a Kysely or Knex query builder, or a query of the `sql` tag, as in these examples.

## Choose the method

| Method | Returns | When it fails |
| --- | --- | --- |
| `query(query)` | A result with `data` (the rows) or `error` | Never throws |
| `queryOrThrow(query)` | `{ data, meta }` | Throws |
| `queryOne(query)` | A result with one row or `null` | Never throws |
| `queryOneOrThrow(query)` | `{ data, meta }`, one row | Throws, also without a row |
| `stream(query)` | An async iterable of rows | Throws while reading |

```typescript
import type { DatasourceInterface } from "@flowblade/core";
import { sql } from "@flowblade/sql-tag";

export const listProducts = async (ds: DatasourceInterface, brand: string) => {
  const { data, error, meta } = await ds.query(
    sql<{ id: number; name: string }>`
      SELECT id, name FROM product WHERE brand = ${brand}
    `,
    { name: "listProducts", timeout: 5_000 } // 5 seconds
  );

  if (error) {
    console.error(error.code, error.message, error.cause);
    return [];
  }
  console.log(`${data.length} rows in ${meta.getTotalTimeMs()}ms`);
  return data;
};
```

- Check `error` first: TypeScript then knows that `data` is set.
- Use the class of the adapter (`KyselyDatasource`, `DuckdbDatasource`...) as type to keep the types of the rows. `DatasourceInterface` is for generic code: its rows are `any`.
- Don't wrap `query()` in a `try`: nothing is thrown. Don't call `queryOrThrow()` without knowing who catches its error.

## Error codes

| `error.code` | Class of `QErrors` | When | `statusCode` |
| --- | --- | --- | --- |
| `QUERY_FAILED` | `QueryFailed` | The query failed | 500 |
| `QUERY_CONFLICT` | `QueryConflict` | A deadlock or another write conflict: it can run again | 409 |
| `ABORTED` | `Aborted` | The `signal` or the `timeout` stopped it | 504 on timeout, 499 otherwise |
| `TOO_MANY_RESULTS` | `TooManyResults` | One row was expected, there are several | 500 |
| - | `NoResult` | `queryOneOrThrow()` got no row | 404 |

`error.cause` is the error of the driver, ie: with the code of a duplicate key. The transactions have other codes: see the `transactions` skill.

```typescript
import { type DatasourceInterface, QErrors } from "@flowblade/core";
import { sql } from "@flowblade/sql-tag";

export const getProduct = async (ds: DatasourceInterface, id: number) => {
  try {
    const { data } = await ds.queryOneOrThrow(
      sql<{ id: number; name: string }>`
        SELECT id, name FROM product WHERE id = ${id}
      `
    );
    return data;
  } catch (error) {
    if (error instanceof QErrors.NoResult) {
      return null;
    }
    throw error;
  }
};
```

When no row is a normal case, `queryOne()` is simpler: its `data` is `null`. To replace the errors by the ones of your framework, use the options `onNoResult`, `onTooManyResults` and `onError`, on a call or in the `defaultOptions` of the datasource. `defaultValue` replaces a missing row.

## Timeout, abort and retry

```typescript
import type { DatasourceInterface } from "@flowblade/core";
import { sql } from "@flowblade/sql-tag";

export const search = async (
  ds: DatasourceInterface,
  name: string,
  request: Request
) => {
  const result = await ds.query(
    sql`SELECT id FROM product WHERE name ${sql.like({ contains: name })}`,
    { signal: request.signal, timeout: 10_000 } // the first one wins
  );
  if (result.error) {
    const status = result.error.code === "ABORTED" ? 504 : 500;
    return new Response("Search failed", { status });
  }
  return Response.json(result.data);
};
```

- `timeout` is in milliseconds. Set a default with `defaultOptions: { query: { timeout: 30_000 }, stream: { timeout: 300_000 } }` in the constructor of the datasource.
- Not all the adapters stop the query on the database: see the skill of the adapter.
- Retries are **off by default**. `{ retry: true }` runs the query again after a conflict (deadlock, serialization failure), 4 attempts at most, the first one included. Databricks SQL doesn't have this option.
- The options: `maxAttempts` (4), `baseDelayMs` (250) and `maxDelayMs` (5000). The delay is random and doubles at each retry: 0-250ms, 0-500ms, then 0-1s. `shouldRetry` replaces the errors that are retried.
- Set them for all the queries with `defaultOptions: { query: { retry: { maxAttempts: 3 } } }`. A call with `retry: false` still makes a single attempt.
- `withDbRetry()` does the same for any function, ie: a transaction of the driver.

## Read the metadata

`meta` is there on success and on failure: `meta.getTotalTimeMs()`, and `meta.getSpansByType("sql")` for the `sql`, `params`, `timeMs`, `affectedRows` and `retries` of the query. Use `affectedRows` to know how many rows an `UPDATE` changed.

## Common mistakes

### CRITICAL: sending the whole result to a client

`meta` has the SQL and the values of its parameters, and `error.message` has the message of the database. `result.toJsonifiable()` only leaves out `error.cause`: keep it for your own logs and tools. Send `data`, or your own error message.

### HIGH: ignoring `error`

`query()` never throws, so a failure that isn't checked is silent. When you have nothing to do with the error, use `queryOrThrow()`.

### HIGH: `queryOne()` on a query without a limit

It doesn't add a `LIMIT`: all the rows are read, then counted. Filter on a unique key, or add `LIMIT 2` (`TOP 2` on SQL Server), which still detects several rows.

### HIGH: retrying a lost connection

The database may have committed the write just before. By default only the conflicts are retried. Keep `isTransientDbError(error)` in your own `shouldRetry`, and only add errors for which nothing has run.

### HIGH: `maxRetries` or `delayMs`

They were removed in 0.23.0. TypeScript reports them, but in JavaScript they are ignored without an error, and a `retry` object is enough to enable 4 attempts. Write `maxAttempts` (the first attempt counts: `maxRetries: 3` is `maxAttempts: 4`, and `maxRetries: 0` is `maxAttempts: 1`), and `baseDelayMs` / `maxDelayMs` for the delay.

### MEDIUM: all the rows in memory

For a large result, loop on `stream()`. Leaving the loop releases the connection. Don't run a query for each row: join, or read by batches.

## When you upgrade the package

The package is in `0.x`: **a minor version can have breaking changes**. Read two files in `node_modules/@flowblade/core/`, for **every** version between the old and the new one:

- `UPGRADE.md`: the breaking changes, and how to migrate. A version without any isn't in it.
- `CHANGELOG.md`: all the changes, the newest first. It's long: only read the versions you need.

Some changes compile but behave differently, ie: a new default timeout: don't rely on the type check only. This skill describes the installed version: trust it over what you remember.

Reference: [results and errors](https://flowblade.pages.dev/docs/core/results-and-errors), [methods](https://flowblade.pages.dev/docs/core/datasource-contract), [retries](https://flowblade.pages.dev/docs/core/retries), [metadata](https://flowblade.pages.dev/docs/core/metadata).

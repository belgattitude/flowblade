---
name: databricks-datasource
description: >
  Use when querying a Databricks SQL warehouse or cluster from Node.js with @flowblade/source-databricks-sql: DatabricksDatasource, opening the DBSQLClient session, the sql tag, parameters, streaming a large result, timeout and cancellation, query tags, retries of the driver, or values such as BIGINT and dates. To join Databricks with another database, use the cross-query skill of @flowblade/sqlduck.
license: MIT
metadata:
  purpose: "Run parameterized Databricks SQL queries with typed results and streams."
  type: core
  library: "@flowblade/source-databricks-sql"
sources:
  - belgattitude/flowblade:docs/content/docs/core/adapters/databricks-sql.mdx
  - belgattitude/flowblade:packages/source-databricks-sql/src/**
---

# Query Databricks SQL with `DatabricksDatasource`

## Setup

```bash
pnpm add @flowblade/source-databricks-sql @databricks/sql
```

```typescript
import { DBSQLClient } from "@databricks/sql";
import { DatabricksDatasource, sql } from "@flowblade/source-databricks-sql";

const client = new DBSQLClient();
await client.connect({
  host: process.env.DATABRICKS_HOST ?? "",
  path: process.env.DATABRICKS_HTTP_PATH ?? "",
  token: process.env.DATABRICKS_TOKEN ?? "",
});
const session = await client.openSession({
  initialCatalog: "main",
  initialSchema: "shop",
});

const ds = new DatabricksDatasource({
  connection: session, // the session, not the client
  defaultOptions: { query: { timeout: 60_000 } }, // 1 minute
});

const brand = "acme";
const { data, error } = await ds.query(
  sql<{ id: number; name: string }>`
    SELECT id, name FROM product WHERE brand = ${brand}
  `,
  { name: "productsByBrand" }
);

if (error) {
  console.error(error.code, error.message, error.cause);
} else {
  console.log(data.length); // data is { id: number; name: string }[]
}

// when the app stops: the session first, then the client
await session.close();
await client.close();
```

- Each `${}` is sent as a parameter. The type describes one row: nothing checks it.
- `query()` never throws: check `error`. `queryOrThrow()` returns `{ data, meta }` or throws.
- A `timeout` (milliseconds) or a `signal` cancels the statement on Databricks. The first query can wait for the warehouse to start: don't set it too short.

The other methods and the error codes are the same for all the adapters: see the `query-results` skill of `@flowblade/core`, or the pages at the end.

## Stream a large result

```typescript
import {
  type DatabricksDatasource,
  sql,
} from "@flowblade/source-databricks-sql";

export const printIds = async (ds: DatabricksDatasource) => {
  const query = sql<{ id: number }>`SELECT id FROM product`;
  for await (const row of ds.stream(query, { chunkSize: 5000 })) {
    console.log(row.id);
  }
};
```

The driver reads in advance: count up to 200 MB of memory per stream.

## Common mistakes

### HIGH: looking for transactions or `retry`

The driver has no transactions, so `ds.transaction()` doesn't exist. There is no `retry` option either: the driver retries by itself what is safe. Set `retryMaxAttempts` and `retriesTimeout` in `client.connect()`: by default, it can retry for 15 minutes.

### HIGH: a `BIGINT` above 2^53

`BIGINT` and `DECIMAL` come back as a `number` and lose their precision. Cast to `STRING` in the query when it matters.

### HIGH: two columns with the same name

The last one wins. Give an alias to each one in a join.

### MEDIUM: `queryTimeout` instead of `timeout`

`queryTimeout` is in seconds, and only works on compute clusters. Use `timeout`.

### MEDIUM: expecting text dates or a column model

`DATE` and `TIMESTAMP` are `Date` objects. `meta.columnModel` isn't set.

## When you upgrade the package

The package is in `0.x`: **a minor version can have breaking changes**. Read `node_modules/@flowblade/source-databricks-sql/CHANGELOG.md`, for **every** version between the old and the new one.

Some changes compile but behave differently, ie: a new default timeout: don't rely on the type check only. This skill describes the installed version: trust it over what you remember.

Reference: [Databricks SQL](https://flowblade.pages.dev/docs/core/adapters/databricks-sql), [SQL tag](https://flowblade.pages.dev/docs/core/sql-tag), [results and errors](https://flowblade.pages.dev/docs/core/results-and-errors).

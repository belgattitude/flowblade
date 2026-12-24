---
name: duckdb-datasource
description: >
  Use when querying DuckDB from TypeScript with @flowblade/source-duckdb: DuckdbDatasource, creating the DuckDBInstance and its connection, the sql tag, reading Parquet or CSV files, streaming, transactions, DuckdbConnectionManager for a server with several queries at the same time, priorities, a full queue, TEMP tables with withConnection, closing the database, or an error such as DuckdbAcquireTimeoutError or a write conflict. To load rows into a table, export files or join databases, use @flowblade/sqlduck.
license: MIT
metadata:
  purpose: "Run typed DuckDB queries, on one connection or several, and close them."
  type: core
  library: "@flowblade/source-duckdb"
sources:
  - belgattitude/flowblade:docs/content/docs/core/adapters/duckdb.mdx
  - belgattitude/flowblade:packages/source-duckdb/src/**
---

# Query DuckDB with `DuckdbDatasource`

## Setup

```bash
pnpm add @flowblade/source-duckdb @duckdb/node-api
```

```typescript
import { DuckDBInstance } from "@duckdb/node-api";
import { DuckdbDatasource, sql } from "@flowblade/source-duckdb";

const instance = await DuckDBInstance.create(":memory:"); // or a file path
const connection = await instance.connect();
const ds = new DuckdbDatasource({ connection });

const category = "books";
const { data, error } = await ds.query(
  sql<{ id: number; name: string }>`
    SELECT id, name FROM product WHERE category = ${category}
  `,
  { name: "productsByCategory", timeout: 30_000 } // 30 seconds
);

if (error) {
  console.error(error.code, error.message, error.cause);
} else {
  console.log(data.length); // data is { id: number; name: string }[]
}

// when the app stops
connection.closeSync();
instance.closeSync();
```

- The option is `connection`, for a connection and for a `DuckdbConnectionManager`.
- Each `${}` is sent as a parameter. The type describes one row: nothing checks it.
- The values are JSON-compatible: a timestamp, a `BIGINT` and a `DECIMAL` are strings. Cast in the query to get a number: `count(*)::INTEGER`.
- `query()` never throws: check `error`. `queryOrThrow()` returns `{ data, meta }` or throws.
- A `timeout` or a `signal` interrupts the query in DuckDB, without affecting the others.

The other methods, the error codes and the retries are the same for all the adapters: see the `query-results` and `transactions` skills of `@flowblade/core`, or the pages at the end.

## Several queries at the same time

A connection runs one query at a time: the others wait. In a server, use a `DuckdbConnectionManager`:

```typescript
import { DuckDBInstance } from "@duckdb/node-api";
import { DuckdbDatasource, sql } from "@flowblade/source-duckdb";
import {
  DuckdbConnectionManager,
  DuckdbQueueFullError,
} from "@flowblade/source-duckdb/connection";

// once per process
const instance = await DuckDBInstance.create("/data/app.duckdb");
const manager = new DuckdbConnectionManager({
  instance,
  maxConnections: 2,
  maxQueueSize: 100, // refuse the next calls, instead of piling them up
});
const ds = new DuckdbDatasource({ connection: manager });

export const countOrders = async () => {
  const { data, error } = await ds.queryOne(
    sql<{ total: number }>`SELECT count(*)::INTEGER AS total FROM orders`,
    { priority: "high" }
  );
  if (error?.cause instanceof DuckdbQueueFullError) {
    return new Response("Too busy", { status: 503 });
  }
  if (error) {
    return new Response("Failed", { status: 500 });
  }
  return Response.json(data);
};

export const shutdown = async () => {
  await manager.close(); // the running queries have 5 seconds to end
  instance.closeSync();
};
```

Each query can use another connection, so a `TEMP` table, a `USE` or a variable is lost after the query. Keep one connection with `withConnection()`:

```typescript
import { type DuckdbDatasource, sql } from "@flowblade/source-duckdb";

export const topProducts = async (ds: DuckdbDatasource) =>
  await ds.withConnection(async (held) => {
    await held.queryOrThrow(
      sql`CREATE TEMP TABLE top AS SELECT id FROM product LIMIT 10`
    );
    const { data } = await held.queryOrThrow(
      sql<{ id: number }>`SELECT id FROM top`
    );
    return data;
  });
```

## Stream and transaction

```typescript
import { type DuckdbDatasource, sql } from "@flowblade/source-duckdb";

export const printIds = async (ds: DuckdbDatasource) => {
  for await (const row of ds.stream(
    sql<{ id: number }>`SELECT id FROM product`
  )) {
    console.log(row.id);
  }
};

export const refresh = async (ds: DuckdbDatasource) =>
  await ds.transactionOrThrow(
    async (tx) => {
      await tx.queryOrThrow(sql`DELETE FROM product`);
      await tx.queryOrThrow(sql`INSERT INTO product SELECT * FROM staging`);
    },
    { retry: { maxAttempts: 3 } }
  );
```

DuckDB has no isolation level, no savepoint and no nested transaction.

## Common mistakes

### CRITICAL: creating the instance per request

Two instances in memory don't share their tables: the new one is empty. Each instance also has its own memory limit. Create the instance, the manager and the datasource once per process.

### HIGH: a query in the loop of a `stream()`

A stream holds its connection until its end. On one connection, the query fails with "connection has an open result". Join in the query, or use a manager.

### MEDIUM: `ds` in the callback of a transaction

Use `tx` for every query, as with the other datasources.

### HIGH: using the connection directly at the same time

A `connection.run()` can land in the middle of a transaction of the datasource. Wrap it: `await withConnectionLock(connection, async () => { ... })`, with `withConnectionLock` of `@flowblade/source-duckdb/connection`.

### MEDIUM: write conflicts with several connections

Two connections writing the same rows give a `QUERY_CONFLICT`. Set `retry: true`, or `maxConnections: 1` when most calls write the same table.

### MEDIUM: inserting many rows

Don't build large `INSERT` queries: use `DuckTableLoader` of `@flowblade/sqlduck`.

## When you upgrade the package

The package is in `0.x`: **a minor version can have breaking changes**. Read two files in `node_modules/@flowblade/source-duckdb/`, for **every** version between the old and the new one:

- `UPGRADE.md`: the breaking changes, and how to migrate. A version without any isn't in it.
- `CHANGELOG.md`: all the changes, the newest first. It's long: only read the versions you need.

Some changes compile but behave differently, ie: a new default timeout: don't rely on the type check only. This skill describes the installed version: trust it over what you remember.

Reference: [DuckDB](https://flowblade.pages.dev/docs/core/adapters/duckdb), [SQL tag](https://flowblade.pages.dev/docs/core/sql-tag), [results and errors](https://flowblade.pages.dev/docs/core/results-and-errors), [transactions](https://flowblade.pages.dev/docs/core/transactions).

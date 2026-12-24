---
name: bun-sql-datasource
description: >
  Use when querying Postgres, or SQLite in memory, on Bun with @flowblade/source-bun-sql: BunSqlDatasource, new SQL() of bun, the sql tag, timeout and abort, transactions, savepoints, retry with the errno of Bun.sql, or a stream() that throws not implemented. Bun only. On Node.js, or with a query builder, use @flowblade/source-kysely.
license: MIT
metadata:
  purpose: "Run typed queries on Bun.sql, with timeouts, retries and transactions."
  type: core
  library: "@flowblade/source-bun-sql"
sources:
  - belgattitude/flowblade:docs/content/docs/core/adapters/bun-sql.mdx
  - belgattitude/flowblade:packages/source-bun-sql/src/**
---

# Query with `Bun.sql` and `BunSqlDatasource`

**Experimental**: the API may change in a minor version. It needs Bun 1.5 or newer, and doesn't run on Node.js. It supports Postgres, and SQLite in memory only: not MySQL, not a SQLite file.

## Setup

```bash
bun add @flowblade/source-bun-sql
bun add -d @types/bun
```

```typescript
import { BunSqlDatasource, sql } from "@flowblade/source-bun-sql";
import { SQL } from "bun";

const connection = new SQL(process.env.DATABASE_URL ?? "");
// or, ie: for tests: new SQL("sqlite://:memory:")

export const ds = new BunSqlDatasource({
  connection,
  defaultOptions: { query: { timeout: 30_000 } }, // 30 seconds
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

// when the app stops
await connection.close();
```

- Each `${}` is sent as a parameter. The type describes one row: nothing checks it.
- `query()` never throws: check `error`. `queryOrThrow()` returns `{ data, meta }` or throws.
- On Postgres, a `timeout` or a `signal` cancels the query. On SQLite, a running query blocks the process until its end.

The other methods, the error codes and the retries are the same for all the adapters: see the `query-results` and `transactions` skills of `@flowblade/core`, or the pages at the end.

## Transaction

```typescript
import { type BunSqlDatasource, sql } from "@flowblade/source-bun-sql";

export const placeOrder = async (ds: BunSqlDatasource, productId: number) =>
  await ds.transactionOrThrow(
    async (tx) => {
      await tx.queryOrThrow(
        sql`UPDATE product SET stock = stock - 1 WHERE id = ${productId}`
      );
      const { data: order } = await tx.queryOneOrThrow(
        sql<{ id: number }>`
          INSERT INTO orders (product_id) VALUES (${productId}) RETURNING id
        `
      );
      return order.id;
    },
    { retry: { maxAttempts: 3 } }
  );
```

- Use `tx` for every query.
- For a query that can fail, use `tx.savepoint(async (sp) => { ... })`, with `sp` and not `tx` in its callback: `tx` is refused there, and its other queries wait for the end of the savepoint.
- On SQLite, there is one connection: a query of `ds` in the callback returns an error, and `isolationLevel` isn't supported.

## Common mistakes

### CRITICAL: the `sql` tag of `bun`

It runs the query by itself, outside of the datasource and its transactions. Import `sql` from `@flowblade/source-bun-sql`.

### HIGH: `stream()`

It throws "not implemented": `Bun.sql` can't read a result in parts. Read by pages, or use `@flowblade/source-kysely` with `pg`.

### HIGH: reading the Postgres code in `cause.code`

`Bun.sql` puts it in `errno`: `cause.errno` is `"23505"` for a duplicate key, and `cause.code` is always `"ERR_POSTGRES_SERVER_ERROR"`. The conflicts are recognized without doing anything, but a `shouldRetry` written for `pg` never matches.

### HIGH: writing `BEGIN` and `COMMIT`

When a statement fails, the transaction stays open on its connection. Use `ds.transaction()`.

### MEDIUM: values that surprise

`BIGINT` and `NUMERIC` of Postgres are strings. A `REAL` can lose its rounding (`0.10000000149011612`): cast it to `NUMERIC`. On SQLite, send `date.toISOString()` instead of a `Date`.

## When you upgrade the package

The package is in `0.x`: **a minor version can have breaking changes**. Read `node_modules/@flowblade/source-bun-sql/CHANGELOG.md`, for **every** version between the old and the new one.

Some changes compile but behave differently, ie: a new default timeout: don't rely on the type check only. This skill describes the installed version: trust it over what you remember.

Reference: [Bun.sql](https://flowblade.pages.dev/docs/core/adapters/bun-sql), [SQL tag](https://flowblade.pages.dev/docs/core/sql-tag), [results and errors](https://flowblade.pages.dev/docs/core/results-and-errors), [transactions](https://flowblade.pages.dev/docs/core/transactions).

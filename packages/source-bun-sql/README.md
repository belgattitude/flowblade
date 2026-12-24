# @flowblade/source-bun-sql

[`Bun.sql`](https://bun.com/docs/runtime/sql) datasource for Flowblade: Postgres, and SQLite in memory. Run the queries of the `sql` tag, and get a `QResult` (rows, error and metadata) instead of exceptions. No driver to install. Same contracts as [`@flowblade/source-kysely`](https://github.com/belgattitude/flowblade/tree/main/packages/source-kysely#readme) and the other datasources.

> ⚠️ **Experimental**: the API may change in a minor release, until `Bun.sql` can read a result in parts. `stream()` needs it: see [oven-sh/bun#51421](https://github.com/oven-sh/bun/issues/51421) and [oven-sh/bun#17181](https://github.com/oven-sh/bun/issues/17181), with a fix in progress in [oven-sh/bun#51453](https://github.com/oven-sh/bun/pull/51453).
>
> It runs on **Bun 1.5 or newer** only. MySQL and the SQLite files aren't supported yet either, see [#1689](https://github.com/belgattitude/flowblade/issues/1689).

## Install

```bash
bun add @flowblade/source-bun-sql
bun add -d @types/bun # with TypeScript
```

> 🤖 Using a coding agent? This package ships a skill, see [Use with coding agents](https://flowblade.pages.dev/docs/coding-agents).

## Quick start

```typescript
import { BunSqlDatasource, sql } from "@flowblade/source-bun-sql";
import { SQL } from "bun";

const ds = new BunSqlDatasource({
  // or new SQL("sqlite://:memory:")
  connection: new SQL(process.env.DATABASE_URL!),
  defaultOptions: { query: { timeout: 30_000 } }, // 30 seconds
});

const { data, error, meta } = await ds.query(
  sql<{ id: number; name: string }>`
    SELECT id, name FROM product WHERE brand = ${brand}
  `,
  { name: "productsByBrand" }
);

if (error) {
  console.error(error.code, error.message, error.cause);
} else {
  console.log(`${data.length} rows in ${meta.getTotalTimeMs()}ms`);
}
```

Import `sql` from this package, not from `bun`: the tag of Bun runs the query by itself, out of the datasource.

| Method | Description |
| --- | --- |
| `query()` | Returns a `QResult` (`data`, `error`, `meta`), never throws |
| `queryOrThrow()` | Returns `{ data, meta }`, throws `QErrors.QueryFailed`, `QErrors.QueryConflict` or `QErrors.Aborted` |
| `queryOne()` | One row or `null`, `TOO_MANY_RESULTS` error with several rows |
| `queryOneOrThrow()` | One row, throws `NoResult` / `TooManyResults` (or returns `defaultValue`) |
| `transaction()` | Commits when the callback returns, rolls back when it throws. Savepoints, isolation level, retries |
| `transactionOrThrow()` | Same, returns `{ data, meta }` or throws |
| `stream()` | Throws: `Bun.sql` can't read the rows one at a time yet |
| `features` | What the database supports |
| `getConnection()` | The `SQL` instance |

## Transactions

```typescript
const { data: orderId } = await ds.transactionOrThrow(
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
  { isolationLevel: "serializable", retry: true }
);
```

The deadlocks and the serialization failures are recognized, for `retry`. In your own `shouldRetry` or `isTransactionConflict`, read the `errno` of the Postgres error: `Bun.sql` doesn't set its `code` like `pg`, see [the docs](https://flowblade.pages.dev/docs/core/adapters/bun-sql#retries).

## Documentation

The [Bun.sql page](https://flowblade.pages.dev/docs/core/adapters/bun-sql) has the differences between Postgres and SQLite, and what to know about the values.

## Tests

They run on Bun, the e2e ones need Docker:

```bash
pnpm test-unit-bun
pnpm test-e2e-bun
```

## License

MIT

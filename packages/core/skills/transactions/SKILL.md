---
name: transactions
description: >
  Use when several queries must succeed or fail together on a flowblade datasource (Kysely, Knex, DuckDB, Bun.sql): ds.transaction, transactionOrThrow, tx.rollback, savepoint, QErrors.DomainRollback, isolationLevel, retry of deadlocks and serialization failures, or an error such as TRANSACTION_FAILED, TRANSACTION_CONFLICT, ROLLED_BACK, "The transaction has ended" or "The savepoint of this callback is still open". For a single query, use query-results.
license: MIT
metadata:
  purpose: "Run several queries in a transaction, with rollbacks, savepoints and retries."
  type: core
  library: "@flowblade/core"
sources:
  - belgattitude/flowblade:docs/content/docs/core/transactions.mdx
  - belgattitude/flowblade:docs/content/docs/core/retries.mdx
  - belgattitude/flowblade:packages/core/src/datasource/transaction.interface.ts
  - belgattitude/flowblade:packages/core/src/utils/transaction.factories.ts
---

# Run queries in a transaction

Give a callback to `ds.transaction()`. It's committed when the callback returns, and rolled back when it throws. Don't write `BEGIN` and `COMMIT` queries.

Kysely, Knex, DuckDB and Bun.sql have transactions. Databricks SQL doesn't. These examples use the `sql` tag: with Kysely or Knex, give their queries instead.

```typescript
import type {
  DatasourceInterface,
  TransactionalDatasourceInterface,
} from "@flowblade/core";
import { sql } from "@flowblade/sql-tag";

type Datasource = DatasourceInterface & TransactionalDatasourceInterface;

export const placeOrder = async (ds: Datasource, productId: number) => {
  const { data: orderId, error } = await ds.transaction(
    async (tx) => {
      await tx.queryOrThrow(
        sql`UPDATE product SET stock = stock - 1 WHERE id = ${productId}`
      );
      const { data: order } = await tx.queryOneOrThrow(
        sql`INSERT INTO orders (product_id) VALUES (${productId}) RETURNING id`
      );
      return order.id as number; // committed, then returned as data
    },
    { name: "placeOrder", retry: { maxAttempts: 3 } }
  );
  if (error) {
    console.error(error.code, error.cause);
    return null;
  }
  return orderId;
};
```

- In the callback, use `tx` for every query, not `ds`, and `await` each one.
- Prefer `tx.queryOrThrow()`: it stops the callback at the first failure.
- `transaction()` never throws. `transactionOrThrow()` returns `{ data, meta }` and rethrows the error of the callback.

## Options

| Option | Description |
| --- | --- |
| `retry` | Off by default. Runs the whole callback again after a deadlock or a serialization failure. `true`, or `{ maxAttempts, baseDelayMs, maxDelayMs, shouldRetry }` (4 attempts, 250ms, 5s by default). For all the transactions: `defaultOptions: { transaction: { retry: true } }` |
| `isolationLevel` | `"serializable"`, `"repeatable read"`... Not with DuckDB nor SQLite |
| `accessMode` | `"read only"` or `"read write"`. Ignored on SQL Server and SQLite |
| `signal` | Aborts it, never committed. There is no `timeout`: use `AbortSignal.timeout(10_000)` |
| `name` | For the logs and the metadata |

`ds.features` tells what the datasource supports: `transactions`, `savepoints`, `isolationLevels`, `accessMode`. In generic code, `supportsTransactions(ds)` checks it and narrows the type.

## When it fails

| What happened | `error.code` | Thrown by `transactionOrThrow()` |
| --- | --- | --- |
| The callback threw, or called `tx.rollback()` | `ROLLED_BACK` | The same error |
| It threw a `QErrors.DomainRollback` | `DOMAIN_ROLLBACK` | The same error |
| `tx.query()` failed and the callback went on | `TRANSACTION_FAILED` | `QErrors.TransactionFailed` |
| The begin, the commit or the rollback failed | `TRANSACTION_FAILED` | `QErrors.TransactionFailed` |
| A conflict with another transaction | `TRANSACTION_CONFLICT` | `QErrors.TransactionConflict` |
| The `signal` aborted | `ABORTED` | `QErrors.Aborted` |

`error.cause` is the original error.

## Refuse for a business reason

Throw a `QErrors.DomainRollback`, to tell a refusal from a real failure:

```typescript
import {
  type DatasourceInterface,
  QErrors,
  type TransactionalDatasourceInterface,
} from "@flowblade/core";
import { sql } from "@flowblade/sql-tag";

export const takeFromStock = async (
  ds: DatasourceInterface & TransactionalDatasourceInterface,
  productId: number
) => {
  const { error } = await ds.transaction(async (tx) => {
    const { data: product } = await tx.queryOneOrThrow(
      sql`UPDATE product SET stock = stock - 1 WHERE id = ${productId} RETURNING stock`
    );
    if (product.stock < 0) {
      throw new QErrors.DomainRollback("OUT_OF_STOCK", {
        details: { productId },
      });
    }
  });

  if (error?.code === "DOMAIN_ROLLBACK") {
    return { ok: false, reason: error.reason };
  }
  if (error) {
    throw error;
  }
  return { ok: true };
};
```

## Continue after a query that can fail

A failed query prevents the commit, even when its error is handled. Run it in a savepoint: only the savepoint is rolled back. DuckDB has no savepoint.

```typescript
import type {
  DatasourceInterface,
  TransactionalDatasourceInterface,
  TransactionDatasourceInterface,
  TransactionSavepointInterface,
} from "@flowblade/core";
import { sql } from "@flowblade/sql-tag";

type Tx = TransactionDatasourceInterface & TransactionSavepointInterface<Tx>;

export const addTag = async (
  ds: DatasourceInterface & TransactionalDatasourceInterface<Tx>,
  tag: string
) =>
  await ds.transactionOrThrow(async (tx) => {
    const { error } = await tx.savepoint(async (sp) => {
      await sp.queryOrThrow(sql`INSERT INTO tag (name) VALUES (${tag})`);
    });
    // a duplicate is fine: the transaction goes on
    await tx.queryOrThrow(sql`UPDATE stats SET updated_at = now()`);
    return { added: error === undefined };
  });
```

- In the callback of the savepoint, use the datasource it receives (`sp`). A query of `tx` is refused, and the whole transaction fails.
- Always `await` the savepoint. While it's open, the other queries and savepoints of `tx` wait for its end: `Promise.all()` of several savepoints runs them one after the other.
- In its callback, don't `await` a query of `tx` started outside: each one waits for the other, until the `signal` aborts.
- `tx.savepointOrThrow()` throws after its rollback.

The types above are only for generic code: the class of the adapter has them.

## Common mistakes

### CRITICAL: a query of `ds` in the callback

With Kysely and Knex, it runs on another connection, outside of the transaction: it isn't rolled back, and it can wait for a row that the transaction locks. Give `tx` to the functions you call.

### CRITICAL: side effects with `retry`

The callback runs again after a conflict. Send the emails and call the APIs after the commit, not in the callback.

### HIGH: `onFailedQuery: "commit"` on Postgres

Postgres silently rolls back a transaction with a failed query. Use a savepoint. The option is only for SQL Server and MySQL.

### HIGH: `tx` in the callback of a savepoint

It fails with "The savepoint of this callback is still open". Give `sp` to the functions you call, and create the nested savepoints with `sp.savepoint()`.

### HIGH: a query that isn't awaited

A query started after the end of the callback is refused, with "The transaction has ended".

### MEDIUM: a nested transaction

Transactions can't be nested. Use a savepoint, or give `tx` to the function.

## When you upgrade the package

The package is in `0.x`: **a minor version can have breaking changes**. Read two files in `node_modules/@flowblade/core/`, for **every** version between the old and the new one:

- `UPGRADE.md`: the breaking changes, and how to migrate. A version without any isn't in it.
- `CHANGELOG.md`: all the changes, the newest first. It's long: only read the versions you need.

Some changes compile but behave differently, ie: a new default timeout: don't rely on the type check only. This skill describes the installed version: trust it over what you remember.

Reference: [transactions](https://flowblade.pages.dev/docs/core/transactions), [retries](https://flowblade.pages.dev/docs/core/retries).

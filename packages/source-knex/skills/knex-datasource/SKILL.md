---
name: knex-datasource
description: >
  Use when running Knex queries through @flowblade/source-knex: KnexDatasource, ds.query, ds.queryBuilder, typing the rows of knex.raw, affected rows of an insert or an update, streaming a Knex query, timeout and abort, or transactions. Not for Kysely: use @flowblade/source-kysely.
license: MIT
metadata:
  purpose: "Run Knex queries with typed results, timeouts, streams and transactions."
  type: core
  library: "@flowblade/source-knex"
sources:
  - belgattitude/flowblade:docs/content/docs/core/adapters/knex.mdx
  - belgattitude/flowblade:packages/source-knex/src/**
---

# Run Knex queries with `KnexDatasource`

It wraps your `knex` instance: same client, driver and pool. It adds results that don't throw, the same shape for every database, timeouts, retries and metadata.

## Setup

```bash
pnpm add @flowblade/source-knex @flowblade/core "knex@^3.3.0" pg pg-query-stream
```

Take the driver of your database: `mysql2`, `tedious` or `better-sqlite3`. `pg-query-stream` is for `stream()` on Postgres. `QErrors` comes from `@flowblade/core`.

```typescript
import { KnexDatasource } from "@flowblade/source-knex";
import knex from "knex";

type Person = { id: number; name: string; active: boolean };

const db = knex({ client: "pg", connection: process.env.DATABASE_URL });

export const ds = new KnexDatasource({
  connection: db,
  defaultOptions: {
    query: { timeout: 30_000 }, // 30 seconds
    stream: { timeout: 300_000 }, // 5 minutes
  },
});

const query = ds
  .queryBuilder<Person>("person")
  .select("id", "name")
  .where("active", true);

const { data, error } = await ds.query(query, { name: "activePeople" });

if (error) {
  console.error(error.code, error.message, error.cause);
} else {
  console.log(data.length);
}
```

- Create one datasource for the whole app. It doesn't own the Knex instance: call `db.destroy()` when the app stops.
- Give the query itself: don't `await` it before, Knex would run it.
- `query()` never throws: check `error`. `queryOrThrow()` returns `{ data, meta }` or throws.

The other methods, the error codes and the retries are the same for all the adapters: see the `query-results` and `transactions` skills of `@flowblade/core`, or the pages at the end.

## What `data` holds

| Query | `data` |
| --- | --- |
| `select`, `returning` | The rows |
| `first()` | `[row]`, or `[]` |
| `update`, `del`, and `insert` on Postgres | `[]`: the count is in `affectedRows` |
| `insert` on MySQL and SQLite | The inserted ids |
| `raw()` | The rows, or `[]`: no `.rows` or `[0]` to read, whatever the database |

```typescript
import type { KnexDatasource } from "@flowblade/source-knex";

export const deactivate = async (ds: KnexDatasource, id: number) => {
  const { meta } = await ds.queryOrThrow(
    ds.queryBuilder("person").where({ id }).update({ active: false })
  );
  const [span] = meta.getSpansByType("sql");
  return span?.affectedRows === 1;
};

type Total = { country: string; total: number };

export const totals = async (ds: KnexDatasource, minimum: number) => {
  const query = ds.queryBuilder.raw(
    "SELECT country, count(*)::int AS total FROM person GROUP BY country HAVING count(*) > ?",
    [minimum]
  );
  // a raw() query has no type: give the one of the array
  const { data } = await ds.queryOrThrow<typeof query, Total[]>(query);
  return data;
};
```

## Stream and transaction

```typescript
import type { KnexDatasource } from "@flowblade/source-knex";

export const printNames = async (ds: KnexDatasource) => {
  const query = ds.queryBuilder("person").select("id", "name");
  for await (const row of ds.stream(query, { chunkSize: 500 })) {
    console.log(row.name);
  }
};

export const addPerson = async (ds: KnexDatasource, name: string) =>
  await ds.transactionOrThrow(
    async (tx) => {
      const { data } = await tx.queryOrThrow(
        tx.queryBuilder("person").insert({ name }).returning("id")
      );
      await tx.queryOrThrow(tx.queryBuilder("audit").insert({ name }));
      return data;
    },
    { retry: { maxAttempts: 3 } }
  );
```

For a query that can fail, use `tx.savepoint(async (sp) => { ... })`, with `sp` and not `tx` in its callback: `tx` is refused there, and its other queries wait for the end of the savepoint.

## Common mistakes

### HIGH: a `signal` doesn't stop a query

With a `signal`, you get `ABORTED` at once, but the query goes on in the database and keeps its connection. A `timeout` cancels it on Postgres and MySQL. For a `stream()`, both cancel it, but in a transaction only on SQL Server.

### HIGH: streaming a large SQLite result

`better-sqlite3` reads all the rows in memory before the first one. Use `@flowblade/source-kysely` for it.

### HIGH: a query of `ds.queryBuilder` awaited in a transaction

Run it with `tx.queryOrThrow()`. Awaited directly, it runs outside of the transaction.

### MEDIUM: `affectedRows` is 0 on SQL Server

Knex doesn't give it for a `raw()` write. Use a query builder.

## When you upgrade the package

Read two files in `node_modules/@flowblade/source-knex/`, for **every** version between the old and the new one:

- `UPGRADE.md`: the breaking changes, and how to migrate. A version without any isn't in it.
- `CHANGELOG.md`: all the changes, the newest first. It's long: only read the versions you need.

Some changes compile but behave differently, ie: a new default timeout: don't rely on the type check only. This skill describes the installed version: trust it over what you remember.

Reference: [Knex](https://flowblade.pages.dev/docs/core/adapters/knex), [results and errors](https://flowblade.pages.dev/docs/core/results-and-errors), [transactions](https://flowblade.pages.dev/docs/core/transactions).

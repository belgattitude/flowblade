---
name: kysely-datasource
description: >
  Use when running Kysely queries through @flowblade/source-kysely: KyselyDatasource, ds.query, ds.queryBuilder, streaming a Kysely query, a timeout or an abort that must cancel the query on the database (inflightQueryAbortStrategy), transactions, withColumnModel, createKyselyMssqlDialect for SQL Server or Azure SQL, a stream that waits forever after a lost connection, or Kysely with Bun.sql.
license: MIT
metadata:
  purpose: "Run Kysely queries with typed results, timeouts, streams and transactions."
  type: core
  library: "@flowblade/source-kysely"
sources:
  - belgattitude/flowblade:docs/content/docs/core/adapters/kysely.mdx
  - belgattitude/flowblade:packages/source-kysely/src/**
---

# Run Kysely queries with `KyselyDatasource`

It wraps your `Kysely` instance: same dialect, driver and pool. It adds results that don't throw, timeouts, retries and metadata.

## Setup

```bash
pnpm add @flowblade/source-kysely kysely pg pg-cursor
```

Take the driver of your database: `mysql2`, or `tedious` and `tarn` for SQL Server only. `pg-cursor` is for `stream()` on Postgres.

```typescript
import { KyselyDatasource, withColumnModel } from "@flowblade/source-kysely";
import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";
import Cursor from "pg-cursor";

type DB = { person: { id: number; name: string; active: boolean } };

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
// without a listener, pg stops the process when an unused connection is lost
pool.on("error", (error) => console.error("Connection lost", error));

const db = new Kysely<DB>({
  dialect: new PostgresDialect({
    pool: withColumnModel(pool),
    cursor: Cursor,
  }),
});

export const ds = new KyselyDatasource({
  connection: db,
  defaultOptions: {
    query: { timeout: 30_000, inflightQueryAbortStrategy: "cancel query" },
    stream: { timeout: 300_000, inflightQueryAbortStrategy: "cancel query" },
  },
});

const query = ds.queryBuilder
  .selectFrom("person")
  .select(["id", "name"])
  .where("active", "=", true);

const { data, error } = await ds.query(query, { name: "activePeople" });

if (error) {
  console.error(error.code, error.message, error.cause);
} else {
  console.log(data.length); // data is { id: number; name: string }[]
}
```

- Create one datasource for the whole app. It doesn't own the Kysely instance: call `db.destroy()` when the app stops.
- Give the query itself: don't call `.execute()` or `.compile()`.
- `query()` never throws: check `error`. `queryOrThrow()` returns `{ data, meta }` or throws.

The other methods, the error codes and the retries are the same for all the adapters: see the `query-results` and `transactions` skills of `@flowblade/core`, or the pages at the end.

## Stream and transaction

```typescript
import type { KyselyDatasource } from "@flowblade/source-kysely";

type DB = { person: { id: number; name: string; active: boolean } };

export const printNames = async (ds: KyselyDatasource<DB>) => {
  const query = ds.queryBuilder.selectFrom("person").select(["id", "name"]);
  for await (const row of ds.stream(query, { chunkSize: 500 })) {
    console.log(row.name);
  }
};

export const rename = async (
  ds: KyselyDatasource<DB>,
  id: number,
  name: string
) =>
  await ds.transactionOrThrow(
    async (tx) => {
      await tx.queryOrThrow(
        tx.queryBuilder.updateTable("person").set({ name }).where("id", "=", id)
      );
      const { data } = await tx.queryOneOrThrow(
        tx.queryBuilder.selectFrom("person").selectAll().where("id", "=", id)
      );
      return data;
    },
    { retry: { maxAttempts: 3 } }
  );
```

- For a query that can fail, use `tx.savepoint(async (sp) => { ... })`, with `sp` and not `tx` in its callback: `tx` is refused there, and its other queries wait for the end of the savepoint.
- In a transaction, a stream keeps the only connection: read it to its end before another query or savepoint. In its loop, a query waits until the `signal` of the transaction aborts, and a savepoint waits forever, even aborted.
- `stream()` only accepts the queries of the query builder, not a raw `sql` query.
- The conflicts of Postgres, SQL Server and MySQL are recognized for `retry`. For another database, give `isTransactionConflict` to the constructor.

## SQL Server

`createKyselyMssqlDialect()` creates the dialect and its pool:

```typescript
import {
  createKyselyMssqlDialect,
  KyselyDatasource,
  TediousConnUtils,
} from "@flowblade/source-kysely";
import { Kysely } from "kysely";

type DB = { person: { id: number; name: string } };

const dialect = createKyselyMssqlDialect({
  // sqlserver://localhost:1433;database=db;user=sa;password=...
  tediousConfig: TediousConnUtils.fromJdbcDsn(process.env.DB_JDBC_DSN ?? ""),
  poolOptions: { min: 0, max: 10 },
});

export const ds = new KyselyDatasource({
  connection: new Kysely<DB>({ dialect }),
});
```

It already gives the column model: don't use `withColumnModel()`.

## Common mistakes

### HIGH: a timeout that doesn't stop the query

By default, Kysely only stops waiting: the query goes on in the database and keeps its connection. Set `inflightQueryAbortStrategy: "cancel query"`, for `query` and for `stream`. On MySQL, also give a `controlConnection` to its dialect: without it, the cancel needs a free connection of the pool.

### HIGH: a stream that waits forever

With `pg` and `mysql2`, a stream never ends when its connection is lost. Wrap the pool with `withColumnModel()`: it then fails with `QUERY_FAILED`. Set a `timeout` too.

### HIGH: `stream()` on Postgres without a cursor

Give `cursor: Cursor`, from `pg-cursor`, to the `PostgresDialect`.

### HIGH: the wrong `sql` tag

For a raw query, use `sql` from `kysely`, not the one of `@flowblade/sql-tag`.

### MEDIUM: `meta.columnModel` is undefined

Wrap the pool with `withColumnModel()`. SQLite has no column model.

### MEDIUM: `Bun.sql`

With `kysely-postgres-js`, `stream()` and `meta.columnModel` don't work, and `controlPostgres: SQL` is needed to cancel a query.

## When you upgrade the package

Read two files in `node_modules/@flowblade/source-kysely/`, for **every** version between the old and the new one:

- `UPGRADE.md`: the breaking changes, and how to migrate. A version without any isn't in it.
- `CHANGELOG.md`: all the changes, the newest first. It's long: only read the versions you need.

Some changes compile but behave differently, ie: a new default timeout: don't rely on the type check only. This skill describes the installed version: trust it over what you remember.

Reference: [Kysely](https://flowblade.pages.dev/docs/core/adapters/kysely), [results and errors](https://flowblade.pages.dev/docs/core/results-and-errors), [transactions](https://flowblade.pages.dev/docs/core/transactions).

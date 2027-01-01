---
name: cross-query
description: >
  Use when one query needs data of several databases with @flowblade/sqlduck: CrossQuery, joining Postgres with SQL Server, MySQL or Databricks, kyselySource, databricksSource, writing the final query with .kysely() or .sql(), caching or invalidating the loaded tables, several calls at the same time, streaming or exporting the result, or an error such as "No cache ttl" or "The statement was built by another CrossQuery instance". For one database, use its datasource. To load rows into a table you keep, use load-tables.
license: MIT
metadata:
  purpose: "Join several databases in one DuckDB query with CrossQuery."
  type: core
  library: "@flowblade/sqlduck"
sources:
  - belgattitude/flowblade:docs/content/docs/sqlduck/cross-query.mdx
  - belgattitude/flowblade:packages/sqlduck/src/cross-query/**
---

# Join several databases with CrossQuery

Each source database runs its own query. `CrossQuery` streams the results into temporary DuckDB tables, runs one DuckDB query on them, then drops them. Don't fetch the rows of each database to join them in JavaScript.

## Setup

```bash
pnpm add @flowblade/sqlduck @flowblade/source-duckdb @flowblade/source-kysely \
  @duckdb/node-api "kysely@^0.29.0" zod
```

- **Kysely 0.29 or newer is required** for `kyselySource` and `.kysely()`.
- Add the driver of each database, ie: `pg` for Postgres, `mysql2` for MySQL, `tedious` and `tarn` for SQL Server only.
- Add `@flowblade/sql-tag` when you write a final query with `.sql()`.

```typescript
import { DuckDBInstance } from "@duckdb/node-api";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import { KyselyDatasource } from "@flowblade/source-kysely";
import { CrossQuery, kyselySource } from "@flowblade/sqlduck/cross-query";
import type { Kysely } from "kysely";
import * as z from "zod";

declare const pgKysely: Kysely<{ user: { id: number; name: string } }>;
declare const mssqlKysely: Kysely<{
  customer: { id: number; user_id: number; active: boolean };
}>;

// one datasource per database
const dsPg = new KyselyDatasource({ connection: pgKysely });
const dsMssql = new KyselyDatasource({ connection: mssqlKysely });

// the DuckDB that joins them
const instance = await DuckDBInstance.create();
const dsDuck = new DuckdbDatasource({ connection: await instance.connect() });

const cross = new CrossQuery({ duckdb: dsDuck });

// 1. Build a statement: no query runs here
const customersByUser = cross.queryBuilder
  .with({
    users: kyselySource(dsPg, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    }),
    customers: kyselySource(dsMssql, {
      query: (qb) =>
        qb
          .selectFrom("customer")
          .select(["id", "user_id"])
          .where("active", "=", true),
      schema: z.strictObject({ id: z.int32(), user_id: z.int32() }),
    }),
  })
  .kysely(({ db }) =>
    db
      .selectFrom("users as u") // the names given to with()
      .innerJoin("customers as c", "c.user_id", "u.id")
      .select((eb) => [
        "u.name",
        eb.cast<number>(eb.fn.countAll(), "integer").as("customers"),
      ])
      .groupBy("u.name")
      .orderBy("u.name")
  );

// 2. Run it, as often as needed
const result = await cross.query(customersByUser);

if (result.error) {
  console.error(result.error.code, result.error.message);
} else {
  console.log(result.data);
}
```

- **Filter and aggregate in the source queries.** Every row they return is copied into DuckDB.
- The Zod schema creates the table of the source. Its types are the ones of the `load-tables` skill: `zodCodecs.dateToString` for a `Date`, not `z.date()`.

## Write the final query: `.kysely()` or `.sql()`

DuckDB runs the final query, whatever the source databases are.

- **Prefer `.kysely()` for simple queries**: joins, filters, groups, sorts. The tables, the columns and the rows are typed from the schemas of the sources, so a typo doesn't compile.
- **Use `.sql()` for the syntax of DuckDB** that Kysely doesn't have (`QUALIFY`, `ASOF JOIN`, `PIVOT`...), or to read a table that isn't a source. You write the type of the rows yourself: nothing checks it.

```typescript
import { sql } from "@flowblade/sql-tag";
import type {
  CrossQuery,
  CrossQuerySource,
} from "@flowblade/sqlduck/cross-query";

type Order = { user_id: number; day: string };

// the last order of each user
export const lastOrders = (
  cross: CrossQuery,
  orders: CrossQuerySource<Order>
) =>
  cross.queryBuilder.with({ orders }).sql(
    ({ ref }) => sql<Order>`
      SELECT user_id, day
      FROM ${ref.orders}
      QUALIFY row_number() OVER (PARTITION BY user_id ORDER BY day DESC) = 1`
  );
```

- In `.sql()`, name the tables with `ref`, never by hand: their real names are random.
- In `.kysely()`, don't give a table alias or a CTE the name of a source: the query is refused. For one expression that Kysely doesn't have, use the `sql` tag of `kysely`, not the one of `@flowblade/sql-tag`.
- In both, cast the aggregates to the type you declare (`eb.cast<number>(eb.fn.sum("x"), "double precision")`, `sum(x)::DOUBLE`): a `BIGINT` comes back as a string otherwise, whatever the row type says.

## Choose how to run it

| Method | Returns | When it fails |
| --- | --- | --- |
| `query(statement)` | A result with `data` or `error` | Never throws |
| `queryOrThrow(statement)` | `{ data, meta }` | Throws |
| `queryOne(statement)` | A result with one row or `null` | Never throws |
| `queryOneOrThrow(statement)` | `{ data, meta }`, one row | Throws, also without a row |
| `stream(statement)` | An async iterable of rows | Throws while reading |

All take `{ signal, timeout }`. The `timeout` is in milliseconds and covers the sources and the DuckDB query.

To write a file or send a download, give the statement to `QueryExporter` as `source`. The rows never go through JavaScript:

```typescript
import type { DuckdbDatasource } from "@flowblade/source-duckdb";
import type { CrossQueryStatement } from "@flowblade/sqlduck/cross-query";
import { QueryExporter } from "@flowblade/sqlduck/export";

export const download = async (
  dsDuck: DuckdbDatasource, // the one given to the CrossQuery
  statement: CrossQueryStatement<{ name: string; customers: number }[]>,
  signal: AbortSignal
) =>
  await new QueryExporter({ datasource: dsDuck }).toResponse({
    source: statement,
    format: { type: "csv", header: true },
    filename: "customers.csv",
    signal,
  });
```

For several queries on the same loaded tables, use `cross.withTables()`.

## Keep the tables between calls

Without a cache, every call loads its sources again. Give a `cache` to the sources that change rarely:

```typescript
import type { DuckdbDatasource } from "@flowblade/source-duckdb";
import type { KyselyDatasource } from "@flowblade/source-kysely";
import { CrossQuery, kyselySource } from "@flowblade/sqlduck/cross-query";
import * as z from "zod";

type DB = { country: { code: string; name: string } };

export const createCross = (dsDuck: DuckdbDatasource) =>
  new CrossQuery({ duckdb: dsDuck, cache: { ttl: "5m" } }); // for the sources without a ttl

export const countriesSource = (dsPg: KyselyDatasource<DB>, tenant: string) =>
  kyselySource(dsPg, {
    query: (qb) => qb.selectFrom("country").select(["code", "name"]),
    schema: z.strictObject({ code: z.string(), name: z.string() }),
    cache: {
      namespace: `pg-main:${tenant}`, // everything that changes the visible rows
      ttl: "1d",
      tags: ["countries"],
    },
  });

// after an update: the next call loads again
export const onCountryChanged = (cross: CrossQuery) =>
  cross.cache.invalidate({ tags: ["countries"] });
```

- Durations are a number of milliseconds or a string: `"500ms"`, `"30s"`, `"10m"`, `"2h"`, `"1d"`.
- The cache is in the process and has no size limit. Keep the `ttl` short for large sources.
- Create one `CrossQuery` for the whole app. With Next.js or another framework that reloads the modules, use `getOrCreateCrossQuery("main", { duckdb: dsDuck })`.

## Several calls at the same time

One DuckDB connection runs one query at a time. In a server, use a `DuckdbConnectionManager`:

```typescript
import type { DuckDBInstance } from "@duckdb/node-api";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import { DuckdbConnectionManager } from "@flowblade/source-duckdb/connection";
import { CrossQuery } from "@flowblade/sqlduck/cross-query";

export const createServerCross = (instance: DuckDBInstance) => {
  const manager = new DuckdbConnectionManager({ instance, maxConnections: 2 });
  const cross = new CrossQuery({
    duckdb: new DuckdbDatasource({ connection: manager }),
    dedupeConcurrentLoads: true, // identical sources loaded at the same time run once
  });
  return { cross, manager }; // on shutdown: await cross.close(), then manager.close()
};
```

## Common mistakes

### CRITICAL: a cache or a deduplication shared between users

When the same query returns other rows for another tenant, role or session, put it in the `namespace`. Otherwise one user gets the rows of another. For the same reason, don't set `dedupeConcurrentLoads` when one datasource instance returns different rows per user.

### HIGH: running a statement with another `CrossQuery`

A statement only runs on the `CrossQuery` that built it. Build it with `cross.queryBuilder` of the same instance, and don't create a `CrossQuery` per request.

### HIGH: not closing one created for a job

Close it at the end of a script, a job or a test. Never close the one of the app at the end of a request.

```typescript
import type { DuckdbDatasource } from "@flowblade/source-duckdb";
import { CrossQuery } from "@flowblade/sqlduck/cross-query";

export const job = async (duckdb: DuckdbDatasource) => {
  // Node.js 22: use close() in a finally, or compile this syntax
  await using cross = new CrossQuery({ duckdb });
  // ... await every call here: closing aborts the ones still running
};
```

### HIGH: a query in the loop of a `stream()`

The stream keeps its connection until the end of the loop, and a second query on it fails. Join it in the statement, or use a `DuckdbConnectionManager`.

### MEDIUM: rows of an API or a file as a source

A source is a Kysely query or a Databricks query (`databricksSource`). Load other rows with the `load-tables` skill, then use the name of their table in `.sql()` (`.kysely()` only knows the sources).

### MEDIUM: sources larger than the memory

The tables are in memory by default. Write them to disk with `storage: { directory: "/data/scratch" }`: the files are deleted for you.

## Check the result

`result.meta.getSpansByType("materialization")` has one item per source: `alias`, `affectedRows`, `timeMs` and `origin` (`"loaded"`, `"cache-hit"`, `"cache-miss"`, `"cache-shared"`, `"deduped"`). Use it to check that the cache works, and to find the slow source. The message of an error names the source that failed.

## When you upgrade the package

The package is in `0.x`: **a minor version can have breaking changes**. Two files in `node_modules/@flowblade/sqlduck/` tell what changed:

- `UPGRADE.md`: the breaking changes by version, and how to migrate. A version without any isn't in it.
- `CHANGELOG.md`: all the changes of every release, the newest first. It's long: only read the versions you need.

Before you change the version, note the installed one. After the install, read **every** version between the old and the new one in `UPGRADE.md`, do its **Migrate** steps, then the same versions in `CHANGELOG.md`. Some changes compile but behave differently, ie: a new default timeout: don't rely on the type check only. This skill describes the installed version: trust it over what you remember.

`@flowblade/source-duckdb`, `@flowblade/source-kysely` and `@flowblade/sql-tag` have the same two files.

Reference: [CrossQuery](https://flowblade.pages.dev/docs/sqlduck/cross-query), [Databricks sources](https://flowblade.pages.dev/docs/sqlduck/cross-query#databricks-sources-databrickssource).

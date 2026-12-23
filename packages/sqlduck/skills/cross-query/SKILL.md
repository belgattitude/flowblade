---
name: cross-query
description: >
  Use when one query needs data of several databases with @flowblade/sqlduck: CrossQuery, joining Postgres with SQL Server, MySQL or Databricks, kyselySource, databricksSource, caching or invalidating the loaded tables, several calls at the same time, streaming or exporting the result, or an error such as "No cache ttl" or "The statement was built by another CrossQuery instance". For one database, use its datasource. To load rows into a table you keep, use load-tables.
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
  @flowblade/sql-tag @duckdb/node-api kysely zod tarn tedious
```

`@flowblade/source-kysely` doesn't load without `tarn` and `tedious`, whatever your database is. Add the driver of your databases too.

```typescript
import { DuckDBInstance } from "@duckdb/node-api";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import { KyselyDatasource } from "@flowblade/source-kysely";
import { sql } from "@flowblade/sql-tag";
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
  .sql(
    ({ ref }) => sql<{ name: string; customers: number }>`
      SELECT u.name, count(*)::INTEGER AS customers
      FROM ${ref.users} u
      JOIN ${ref.customers} c ON c.user_id = u.id
      GROUP BY u.name
      ORDER BY u.name`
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
- The final query is **DuckDB SQL**, whatever the source databases are.
- Name the tables with `ref`, never by hand: their real names are random.
- The Zod schema creates the table of the source. Its types are the ones of the `load-tables` skill: `zodCodecs.dateToString` for a `Date`, not `z.date()`.
- Cast the aggregates (`count(*)::INTEGER`, `sum(x)::DOUBLE`): a `BIGINT` comes back as a string otherwise, whatever the row type says.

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
  new CrossQuery({ duckdb: dsDuck, cache: { ttl: "5m" } }); // the default ttl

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
import {
  DuckdbConnectionManager,
  DuckdbDatasource,
} from "@flowblade/source-duckdb";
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

A source is a Kysely query or a Databricks query (`databricksSource`). Load other rows with the `load-tables` skill, then use the name of their table in `.sql()`.

### MEDIUM: sources larger than the memory

The tables are in memory by default. Write them to disk with `storage: { directory: "/data/scratch" }`: the files are deleted for you.

## Check the result

`result.meta.getSpansByType("materialization")` has one item per source: `alias`, `affectedRows`, `timeMs` and `origin` (`"loaded"`, `"cache-hit"`, `"cache-miss"`, `"cache-shared"`, `"deduped"`). Use it to check that the cache works, and to find the slow source. The message of an error names the source that failed.

Reference: [CrossQuery](https://flowblade.pages.dev/docs/sqlduck/cross-query), [Databricks sources](https://flowblade.pages.dev/docs/sqlduck/cross-query#databricks-sources-databrickssource).

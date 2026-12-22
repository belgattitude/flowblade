# Cross-query

## Introduction

Applications often keep related data in separate databases. For example, a report might need customer records from Postgres and orders from SQL Server. You could fetch both result sets into your application and join them there, but that moves relational work out of SQL and leaves your application to coordinate the queries.

`CrossQuery` (`@flowblade/sqlduck/cross-query`) lets each source database run its own query, then streams those results into DuckDB tables and runs one DuckDB SQL query across them. This gives you a single place to express the cross-database join or aggregation without building a separate query engine.

The approach is similar in spirit to [JetBrains DataGrip's DuckDB integration](https://duckdb.org/2026/11/05/jetbrains-datagrip): both use DuckDB to query across database connections. The implementations differ: DataGrip uses custom DuckDB table functions, while CrossQuery materializes source-query results into temporary tables before running the DuckDB query. By default, per-run tables are dropped afterward; cached source tables remain until they expire or are invalidated, and cleanup is best effort (see [Lifecycle and cleanup](#lifecycle-and-cleanup)).

`CrossQuery` is a flowblade datasource (it implements `DatasourceInterface` of `@flowblade/core`) and, like Kysely, it separates **building** a query from **running** it. It supports several sources, any datasource, file storage, a streaming variant and aborts reported as `ABORTED`.

## Contents

- [Introduction](#introduction)
- [Quick start](#quick-start)
- [Statements: build, then run](#statements-build-then-run)
- [Building the query with Kysely](#building-the-query-with-kysely)
- [Binding a query to its datasource: `kyselySource`](#binding-a-query-to-its-datasource-kyselysource)
- [Databricks sources: `databricksSource`](#databricks-sources-databrickssource)
- [Memory or file storage](#memory-or-file-storage)
- [Load strategy and concurrency](#load-strategy-and-concurrency)
- [Deduplicating concurrent loads](#deduplicating-concurrent-loads)
- [Caching the materialized tables](#caching-the-materialized-tables)
- [Steps in the meta and the logs](#steps-in-the-meta-and-the-logs)
- [Streaming the result](#streaming-the-result)
- [Exporting the result](#exporting-the-result)
- [Several queries on the same tables: `withTables`](#several-queries-on-the-same-tables-withtables)
- [Aborting](#aborting)
- [Errors](#errors)
- [Lifecycle and cleanup](#lifecycle-and-cleanup)
- [One instance per process: `getOrCreateCrossQuery`](#one-instance-per-process-getorcreatecrossquery)
- [Limitations](#limitations)

## Quick start

```typescript
import { DuckDBInstance } from "@duckdb/node-api";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import { KyselyDatasource } from "@flowblade/source-kysely";
import {
  CrossQuery,
  kyselySource,
} from "@flowblade/sqlduck/cross-query";
import * as z from "zod";

// 1. The source databases, each one wrapped by a flowblade datasource
const dsPg = new KyselyDatasource<PgDB>({ connection: pgKysely });
const dsMssql = new KyselyDatasource<MssqlDB>({ connection: mssqlKysely });

// 2. The DuckDB where the sources are materialized and queried
const instance = await DuckDBInstance.create();
const dsDuck = new DuckdbDatasource({ connection: await instance.connect() });

// 3. Configure once...
const cross = new CrossQuery({ duckdb: dsDuck });

// 4. ...build a statement (no I/O)...
const salesByUser = cross.queryBuilder
  .with({
    users: kyselySource(dsPg, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    }),
    orders: kyselySource(dsMssql, {
      query: (qb) =>
        qb
          .selectFrom("order")
          .select(["user_id", "total"])
          .where("status", "=", "paid"),
      schema: z.strictObject({ user_id: z.int32(), total: z.int32() }),
    }),
  })
  // the aliases of the sources are the (typed) tables of a Kysely query,
  // DuckDB runs it
  .kysely(({ db }) =>
    db
      .selectFrom("users as u")
      .innerJoin("orders as o", "o.user_id", "u.id")
      .select((eb) => [
        "u.name",
        eb.cast<number>(eb.fn.sum("o.total"), "integer").as("total"),
      ])
      .groupBy("u.name")
      .orderBy("total", "desc")
  );

// 5. ...and run it as often as needed
const result = await cross.query(salesByUser);

if (result.error) {
  // QError: a failed source or query ("QUERY_FAILED") or an abort ("ABORTED").
  // The temporary tables are already dropped.
  console.error(result.error.code, result.error.message);
} else {
  console.log(result.data); // { name: string; total: number }[]
  // One "materialization" span per source (alias, origin, ddl, affectedRows,
  // timeMs, tableName), then the sql span of the DuckDB query and the cleanup,
  // see "Steps in the meta and the logs"
  console.log(result.meta.getSpansByType("materialization"));
}
```

`query()` never throws: it returns a `QResult`, like the datasources. The query is built with Kysely on the aliases of the sources (see [Building the query with Kysely](#building-the-query-with-kysely)); use `.sql()` with a `sql` tag for DuckDB specific syntax.

## Statements: build, then run

`cross.queryBuilder.with(sources).sql(build)` builds a **statement**: an immutable definition holding the sources and the DuckDB query. Building does nothing (no I/O), so a repository can return a statement, and the caller decides how to consume it:

```typescript
// repository
export const salesByUser = (since: Date) =>
  cross.queryBuilder
    .with({ users: usersSource(dsPg), orders: ordersSince(dsMssql, since) })
    .sql(({ ref }) => sql<Row>`SELECT ... FROM ${ref.users} u JOIN ${ref.orders} o ...`);

// caller
await cross.query(salesByUser(since), { signal });       // QResult, never throws
await cross.queryOrThrow(salesByUser(since));            // { data, meta }, throws
await cross.queryOne(salesByUser(since));                // one row or null
for await (const row of cross.stream(salesByUser(since))) {}
await exporter.toResponse({ source: salesByUser(since), format: { type: "parquet" }, filename: "sales.parquet" });
```

- The `sql` function receives `{ ref, tables }` for the materialized tables: `ref` embeds them in the `sql` tag, `tables` gives `Table` objects (`getFullName()`, `databaseName`...). The keys come from the keys of `sources`: a typo is a compile error. The aliases must be valid DuckDB identifiers (letters, digits and underscores).
- The rows type comes from `sql<Row>`.
- `.cache({ ttl })` returns a copy of the builder or statement with the `ttl` of its runs, see [Choosing the ttl](#choosing-the-ttl).
- `statement.compile()` returns the compiled source queries (SQL, parameters, cache key). The DuckDB query itself can't be compiled in advance: the names of the temporary tables are generated when it runs.
- A statement can only be run by the `CrossQuery` that built it.

The datasource methods take the standard options (`name`, `signal`, `timeout`, and `chunkSize` for `stream()`):

| Method | Returns | On failure |
| --- | --- | --- |
| `query(statement, options?)` | `QResult` of the rows | error result (`QUERY_FAILED`, `ABORTED`) |
| `queryOrThrow(statement, options?)` | `{ data, meta }` | throws `QErrors.QueryFailed` / `QErrors.Aborted`, or your `onError` factory |
| `queryOne(statement, options?)` | `QResult` of one row or `null` | error result, `TOO_MANY_RESULTS` for several rows |
| `queryOneOrThrow(statement, options?)` | `{ data, meta }` of one row | throws, also with no row (unless `defaultValue`) or several |
| `stream(statement, options?)` | async iterator of rows | throws while iterating |

The error factories can also be set for the whole instance with the `defaultOptions` param of `CrossQuery` (`queryOrThrow`, `queryOneOrThrow`), like the other datasources. So can the `timeout` of `query` and `stream`. `getConnection()` returns the DuckDB connection.

## Building the query with Kysely

Use `.kysely()` instead of `.sql()` when you want to build the final DuckDB query with Kysely's typed query builder. This is separate from the Kysely query in `kyselySource`: source queries still run on their own datasources, while this builder describes the single query DuckDB runs over the materialized source tables.

```typescript
const users = kyselySource(dsPg, {
  query: (qb) => qb.selectFrom("user").select(["id", "name"]),
  schema: z.strictObject({ id: z.int32(), name: z.string() }),
});
const orders = kyselySource(dsMssql, {
  query: (qb) => qb.selectFrom("order").select(["user_id", "total"]),
  schema: z.strictObject({ user_id: z.int32(), total: z.int32() }),
});

const salesByUserWithKysely = cross.queryBuilder
  .with({ users, orders })
  .kysely(({ db }) =>
    db
      .selectFrom("users as u")
      .innerJoin("orders as o", "o.user_id", "u.id")
      .select((eb) => [
        "u.name",
        eb.cast<number>(eb.fn.sum("o.total"), "integer").as("total"),
      ])
      .groupBy("u.name")
      .orderBy("total", "desc")
  );
// CrossQueryStatement<{ name: string; total: number }[]>

await cross.query(salesByUserWithKysely); // like any statement: stream, export, cache...
```

- The `db` supplied to the callback is compile-only: it uses Kysely's Postgres dialect to generate SQL, which DuckDB runs. It is not a connection to a source database. The generated table names (including their database and schema when configured) replace the source aliases.
- The callback runs when the statement executes, after its sources have been materialized; building the statement does no I/O. `kysely` is an optional peer dependency and is loaded only when a `.kysely()` statement executes.
- Use Kysely's `sql` tag inside the callback (for example, `import { sql as ksql } from "kysely"`) for expressions the builder can't express. Use `.sql()` with `sql` from `@flowblade/sql-tag` when you want to write the DuckDB query directly. Joins, aggregations, subqueries, CTEs (including recursive CTEs) and bound parameters are supported.
- **Cast what DuckDB returns as another type**: `sum()` can come back as a `bigint` or a string, `cast(..., "integer")` gives the type you declared. The row type is what you declare, like with the `sql` tag.
- A table or subquery alias, or a CTE, **named like a source** is refused (`QUERY_FAILED`): `selectFrom("orders as users")` would have its `users` references replaced. Rename it; column aliases can use any name.
- Kysely compiles parameters as `$1`, `$2`, and so on. An inlined SQL literal that itself contains text like `$1` can be mistaken for a parameter placeholder; avoid placeholder-looking text in inlined literals and use bound values instead.

## Binding a query to its datasource: `kyselySource`

`kyselySource(datasource, { query, schema })` binds a query to **the datasource that runs it**.

```typescript
const users = kyselySource(dsPg, {
  query: (qb) => qb.selectFrom("user").select(["id", "name"]),
  schema: z.strictObject({ id: z.int32(), name: z.string() }),
});
```

- The `query` callback receives the `queryBuilder` of the datasource. A query can't be built for one database and run on another one (for instance Postgres SQL sent to MSSQL).
- The rows type is inferred from the query and checked against the zod schema: a wrong column type, a missing column or an unknown table is a compile error.
- The zod schema creates the DuckDB table and validates and converts the values (see the [column types](./duckdb_zod_schema_types.md)).
- The rows are read with `datasource.stream()`, so the logging and the error mapping of the datasource apply.

You can use any datasource exposing `queryBuilder` and `stream()` (`DatasourceInterface` from `@flowblade/core`).

### Several sources from the same database

Sources are independent: the same datasource can be used several times.

```typescript
sources: {
  recentOrders: kyselySource(dsMssql, {
    query: (qb) =>
      qb.selectFrom("order").select(["id", "user_id"]).where("created_at", ">", since),
    schema: z.strictObject({ id: z.int32(), user_id: z.int32() }),
  }),
  orderLines: kyselySource(dsMssql, {
    query: (qb) => qb.selectFrom("order_line").select(["order_id", "sku", "qty"]),
    schema: z.strictObject({ order_id: z.int32(), sku: z.string(), qty: z.int32() }),
  }),
}
```

## Databricks sources: `databricksSource`

`databricksSource(datasource, { query, schema })` does the same for a [`DatabricksDatasource`](../../source-databricks-sql/README.md), with a query written with the `sql` tag:

```typescript
import { DatabricksDatasource, sql } from "@flowblade/source-databricks-sql";
import { zodCodecs } from "@flowblade/sqlduck";
import { databricksSource } from "@flowblade/sqlduck/cross-query";

const dsDatabricks = new DatabricksDatasource({ connection: session });

const sales = databricksSource(dsDatabricks, {
  query: sql<{ user_id: number; total: number; last_sale: Date }>`
    SELECT user_id, CAST(sum(amount) AS DECIMAL(18, 2)) AS total, max(sold_at) AS last_sale
    FROM main.shop.sales
    WHERE country = ${country}
    GROUP BY user_id`,
  schema: z.strictObject({
    user_id: z.int32(),
    total: z.number().multipleOf(0.01),
    last_sale: zodCodecs.dateToString, // DATE and TIMESTAMP
  }),
});

// joined like any other source
const statement = cross.queryBuilder.with({ users, sales }).sql(/* ... */);
```

- The row type given to `sql` is checked against the schema, but not against Databricks: you write it yourself, unlike a Kysely query. It can be omitted, the rows then have the type of the schema.
- Aggregate and filter in the source query: only its result is sent to DuckDB.
- The Databricks driver returns `BIGINT` as a `number`, which loses precision above 2^53: cast it to `STRING` when it matters.
- With `cache`, the `namespace` must identify the workspace and the permissions of the session, and its default catalog and schema when the query doesn't qualify the tables.
- `cache`, `dedupeConcurrentLoads`, aborts and exports work like with the other sources.

## Memory or file storage

By default, the temporary tables live in the current (usually in-memory) database of the DuckDB connection. For large materializations, use a file.

```typescript
// 1. In memory (default)
new CrossQuery({ duckdb: dsDuck });
new CrossQuery({ duckdb: dsDuck, storage: "memory" });

// 2. In a DuckDB file: attached on first use, detached by close()
const cross = new CrossQuery({
  duckdb: dsDuck,
  storage: { file: "/data/scratch.duckdb" },
});
try {
  await cross.query(statement);
} finally {
  await cross.close(); // detaches the file (the file itself is kept)
}

// 3. In a database you already attached yourself
await dsDuck.getConnection().run("ATTACH '/data/scratch.duckdb' AS scratch");
new CrossQuery({
  duckdb: dsDuck,
  storage: { database: "scratch", schema: "staging" }, // the schema must already exist
});
```

- The tables are dropped after every call, except the ones of [cached sources](#caching-the-materialized-tables). Tables loaded in a file are checkpointed once loaded.
- `close()` closes **immediately**: the calls in progress are aborted (`query()` returns an error, `stream()` and the exports throw, the `signal` of the query callback is aborted) and their tables dropped, the cached tables are dropped, then a file attached by the `CrossQuery` is **detached**. The file is not deleted. New calls are rejected while closing. Use `close({ graceful: true })` to let the calls in progress finish first (up to 2 seconds), or `close({ graceful: { timeout: "10s" } })`: the calls still running when the timeout is over are aborted.
- Several `CrossQuery` of the same DuckDB instance can use the same `file`: it's detached when the last one is closed.
- `database` and `schema` must be valid, non-reserved DuckDB identifiers, otherwise the constructor throws.

## Load strategy and concurrency

```typescript
import { NativeChunkAppenderStrategy } from "@flowblade/sqlduck/loader";

const cross = new CrossQuery({
  duckdb: dsDuck,
  // How the rows are written into the temporary tables.
  // Any LoadStrategy; default: new ChunkAppenderStrategy()
  strategy: new NativeChunkAppenderStrategy(),
  // Number of sources loaded at the same time. Default: 1
  concurrency: 2,
});
```

- The source queries are streamed with the `chunkSize` of the strategy.
- `concurrency` overlaps the **fetching** of the sources (a slow postgres and a slow mssql at the same time). The writes into DuckDB share one connection. The first source failing aborts the loads in progress and the ones not started.
- The default (`1`) is the safe choice. Raise it when the sources are slow to answer.

See the [loader documentation](./loader.md) for the strategies.

## Deduplicating concurrent loads

By default, ten identical calls made at the same time run each source query ten times. With `dedupeConcurrentLoads` the first call loads the source, the others wait for it and use the same table:

```typescript
const cross = new CrossQuery({
  duckdb: dsDuck,
  dedupeConcurrentLoads: true, // default: false
});

// the source queries run once
await Promise.all([cross.query(statement), cross.query(statement)]);
```

- **It isn't a cache.** The table is dropped after its last call, and a call made once the load is done loads again. To reuse a table between calls, see [caching](#caching-the-materialized-tables). Sources with a `cache` option already share their loads, with or without this option.
- **Loads are identical** when they have the same datasource instance, compiled SQL, parameters and schema. Two datasource instances never share, even on the same database.
- **A call can get rows read slightly before it started.** If you update a row then query it, the call may join a load started before the update. `random()` or `now()` in a source query give the same values to all the calls sharing it.
- **Don't enable it when one datasource instance returns different rows per user**, ie: a session setting used by row-level security. One user would get the rows of another.
- Aborting one call only stops it from waiting, the load is aborted when its last call gives up. When the load fails, every waiting call gets the error.
- Don't change the materialized tables in `withTables()`: another call may be reading the same one.
- Loads aren't shared inside a DuckDB transaction, or when a parameter can't be compared (a custom class instance).
- The same query under two aliases of one call is loaded once only if both load at the same time (`concurrency` of 2 or more).

## Caching the materialized tables

By default every call loads its sources and drops the tables afterwards. A source with a `cache` option keeps its table for the next calls instead, until it expires or is invalidated:

```typescript
const users = kyselySource(dsPg, {
  query: (qb) => qb.selectFrom("user").select(["id", "name"]),
  schema: z.strictObject({ id: z.int32(), name: z.string() }),
  cache: {
    namespace: "pg-main", // identifies the database, required
    ttl: "10m", // 500, "500ms", "30s", "10m", "2h" or "1d", see "Choosing the ttl"
    tags: ["users"], // optional, to invalidate
  },
});

const statement = cross.queryBuilder.with({ users }).sql(/* ... */);

await cross.query(statement); // loads the source
await cross.query(statement); // reuses the table, no query on dsPg

cross.cache.invalidate({ tags: ["users"] }); // the next call loads again, also if one is loading
cross.cache.invalidate({ namespace: "pg-main" }); // all the sources of a database
cross.cache.prune(); // drop the expired tables now
cross.cache.size(); // number of cached tables
cross.cache.entries(); // the cached tables: tableName, sourceDatabase, namespace, tags, loadedAt, loadTimeMs, rows, expiresAt, inUse
await cross.cache.clear(); // drop them all (also done by close())
```

To remove expired tables periodically, set `pruneInterval` in the `CrossQuery` cache defaults:

```typescript
const cross = new CrossQuery({
  duckdb: dsDuck,
  cache: { ttl: "5m", pruneInterval: "1m" },
});
```

`pruneInterval` is optional and unset by default. Use a positive finite number of milliseconds or a positive duration string with `ms`, `s`, `m`, `h` or `d` units, such as `"1m"`; invalid, non-positive or non-finite values throw when `CrossQuery` is constructed. The timer starts when the first cached source is used, stops on `close()`, and starts again if another cached source is used afterward. It does not keep the process alive.

- **Sources with different keys have their own `ttl` and `tags`**: a reference table can be kept for a day while another one is kept for a minute, in the same call. Sources sharing a key combine their tags and use the shortest TTL.
- **The key** is a hash of the `namespace`, the compiled SQL, its parameters and the schema of the table. A different query, parameter or schema is a different entry.
- Cached parameters must be primitives, `Date`, `Buffer`, arrays or plain objects made of those values. Custom class instances and cyclic objects are rejected because their database representations can't be safely inferred for a cache key; run such a source without caching.
- **`namespace` is required** and must distinguish every context that can change visible rows: database, tenant, credentials/role, row-level security, and session settings. A datasource doesn't tell which database or authorization context it uses, so the same query run with different visibility must use different namespaces, otherwise one caller can receive another context's cached rows. It can be computed: ``namespace: `pg:${tenantId}:${role}` ``.
- **Concurrent calls share one load.** Ten requests needing the same expired source trigger a single query. Aborting one call stops it from waiting; the shared load is aborted when its last waiting call gives up.
- **A table in use is never dropped.** When it expires, is replaced or invalidated while a call is using it, it is dropped once that call is done, and the next call loads a fresh one. Expired tables are also dropped lazily at the start of every call.
- **A failed load is not cached** and leaves no table behind.
- **Calls inside a DuckDB transaction bypass the cache.** This avoids sharing a load that is waiting for the transaction's connection lock and prevents rolled-back tables from remaining cached.
- `cross.cache.clear()` is not allowed inside a DuckDB transaction: a rollback could restore dropped tables after the cache registry has forgotten them.
- **Invalidating while a source is loading is safe.** `invalidate()` (and `clear()`) also apply to the loads in progress: the calls waiting for them still get their table, but it isn't kept and is dropped afterwards, since what it read may be older than the invalidation. Such a load is reported with `origin: "loaded"`, and the next call reads the source again.
- **It applies to every way of running a statement** (`query()`, `stream()`, the exports...), and sources with and without `cache` can be mixed in a call.
- Cached tables are named `_cache_<alias>_<random>` (`_mat_…` for the others) and live in the storage of the `CrossQuery`: with `storage: { file }` they are in the attached file, and `close()` drops them.

### Choosing the ttl

The `ttl` in force is, by priority:

1. the `ttl` of the **statement** (`.cache({ ttl })` on the builder or the statement), for all its cached sources,
2. the `cache.ttl` of the **source**,
3. the `cache.ttl` of the **`CrossQuery`**, the default of the sources that have none.

If none is set, the run fails (`QUERY_FAILED`, "No cache ttl for the namespace …").

```typescript
// default: the sources only need a namespace
const cross = new CrossQuery({ duckdb: dsDuck, cache: { ttl: "5m" } });

const users = kyselySource(dsPg, { query, schema, cache: { namespace: "pg-main" } }); // 5m
const countries = kyselySource(dsPg, { query, schema, cache: { namespace: "pg-main", ttl: "1d" } }); // 1d

// for one statement: ie. a report that needs fresher data
const fresh = cross.queryBuilder
  .with({ users, countries })
  .cache({ ttl: "30s" })
  .sql(({ ref }) => sql`...`);
```

The `ttl` of a statement means two things:

- a cached table is **reused only if it was loaded less than `ttl` ago**: a 2 minutes old table, valid for its source (`10m`), is loaded again by a statement with `ttl: "1m"` and replaces the cached one,
- a table **loaded by the call expires after `ttl`**, so the next calls see it as the call defined it, unless they have their own `ttl`.

A longer `ttl` on a statement can't revive an expired table: it is reused while valid for its own `ttl`, or the one the call gave it when loading it. Sources without `cache` are not affected by any of it.

Limits to know:

- The cache lives **in the process** and in the storage of the `CrossQuery`. It isn't shared by several `CrossQuery` instances nor by several processes, and it isn't reloaded after a restart (the tables of a file are not reused).
- **Cached tables in memory are uncompressed**: `cache: { memory: { compress: true } }` checkpoints the database after each load of a cached source, which compresses its table. It costs about 30 ms plus 25 ms per million rows on each load (5 to 8% of the load for large tables) for a table about 2x smaller (10x on repetitive data, little on random values). Sources without `cache` and file or attached storage are unaffected.
- There is **no size limit**: only the `ttl`, `invalidate()` and `prune()` release the memory. Expired tables stay in memory until the next call or `prune()`. `pruneInterval` periodically removes expired tables, but doesn't change whether a table is fresh enough to reuse; a table in use is retained until its call releases it. Keep the `ttl` short for large sources, or choose a file storage.
- The `ttl` is the only freshness guarantee. A query using `now()` or `random()` hashes the same each time and is served from the cache until it expires.
- Refreshing a table that is in use briefly holds both copies.
- A crash can leave `_cache_…` tables in a file storage (`close()` drops them): drop them by hand.

## Steps in the meta and the logs

Every step of a call is reported in the meta of the result (also when it fails) and in the `debug` log of the `CrossQuery` logger:

| Step | Meta span | Notes |
| --- | --- | --- |
| Attach the file (`storage: { file }`) | `cross-query:attach` | only in the call that attaches it |
| Materialize each source | `materialization` | one per source, in order, see below |
| Your DuckDB query | `sql` | added by `dsDuck` |
| Cleanup | `cross-query:cleanup` | `affectedRows` is the number of tables dropped, cached tables are given back, not dropped |

A `materialization` span has the `alias` of the source and its `origin`:

| `origin` | Meaning | `ddl` / `timeMs` |
| --- | --- | --- |
| `loaded` | created for the call, dropped afterwards | the DDL, the load time |
| `cache-miss` | created for the call, kept for the next ones | the DDL, the load time |
| `cache-hit` | already materialized by a previous call | empty, `0` |
| `cache-shared` | waited for the load of a concurrent call | empty, the time spent waiting |
| `deduped` | same for a source without `cache`, see [Deduplicating concurrent loads](#deduplicating-concurrent-loads) | empty, the time spent waiting |

```typescript
const result = await cross.query(statement);
result.meta.getSpans().map((span) => span.type);
// ["cross-query:attach", "materialization", "materialization", "sql", "cross-query:cleanup"]
result.meta
  .getSpansByType("materialization")
  .map(({ alias, origin, affectedRows }) => ({ alias, origin, affectedRows }));
// [{ alias: "users", origin: "cache-hit", affectedRows: 2 }, ...]
```

When a source fails, the meta of the error result holds the steps done before the failure (the sources already loaded) and the cleanup. When several sources are loaded at the same time, the failure aborts the others, so which of them are reported depends on timing. `stream()`, the exports and `withTables()` throw and have no meta, their steps are in the logs.

In the logs, the source queries are named after their alias (`Streaming query "users"` in the `KyselyDatasource` logs), and the `CrossQuery` logger reports the sources being materialized, each source with its origin, table and cache key, a summary (`2 loaded, 1 cache-hit`) and the cleanup. The file attach is logged at `info`.

## Streaming the result

`stream()` is the streaming variant of `query()`: rows are yielded while DuckDB produces them, instead of being all kept in memory.

```typescript
for await (const row of cross.stream(salesByUser, { signal })) {
  console.log(row.name, row.total);
}
```

- The sources are materialized when the iteration starts. The tables are dropped when it ends, whatever the outcome: completion, `break` or an error thrown in the loop.
- Like the datasources `stream()`, it **throws** while iterating, it doesn't return a `QResult`: `QErrors.QueryFailed` when a source fails, `QErrors.Aborted` when aborted.
- Use `for await` (or call `iterator.return()`): the cleanup runs when the iteration ends. An iterator started and then abandoned keeps its tables and its connection busy until `idleTimeoutMs` is over, or the call is aborted.
- **A consumer that stops reading is cut off**: when it takes more than `idleTimeoutMs` (60 seconds by default) between two reads, the stream is closed, its tables are dropped and the next read throws `QErrors.Aborted`. An abort releases them right away. Raise it when processing a row can take longer: `cross.stream(statement, { idleTimeoutMs: 5 * 60_000 })`, or `defaultOptions.stream` for all the streams (`Infinity` disables it).
- **The DuckDB connection is busy until the iteration ends.** DuckDB refuses another query on a connection while a stream is open (`Resource In Use Error`). Don't run another query on the same connection in the loop; open a second connection from the same DuckDB instance if you need to (it sees the same tables).

## Exporting the result

A statement is exportable: give it as `source` to the [`QueryExporter`](https://github.com/belgattitude/flowblade/blob/main/packages/sqlduck/README.md#export-a-query) (CSV, Parquet or Excel). The export is a DuckDB `COPY`: the rows never go through JavaScript. The sources are materialized before the export, and the tables dropped once it is done.

```typescript
import { QueryExporter } from "@flowblade/sqlduck/export";

const exporter = new QueryExporter({ datasource: dsDuck });

const exported = await exporter.toFile({
  source: salesByUser,
  format: { type: "parquet" },
  file: "/data/exports/totals.parquet",
});

exported.rowCount; // rows written
```

All the options of the exporter are available (`format`, `mapQuery`, `selectColumns`, `signal`, `filename`, `url`...):

```typescript
// To an object storage (a DuckDB secret must give access to it)
await exporter.toObjectStorage({
  source: salesByUser,
  format: { type: "parquet" },
  url: "az://container/2026/sales.parquet",
});

// As a download response (ie: in a route handler)
return await exporter.toResponse({
  source: salesByUser,
  format: { type: "csv", header: true },
  filename: "sales.csv",
  selectColumns: { name: "Name", total: "Total" },
  signal: request.signal,
});
```

The same statement is consumed by `query()` in one handler and exported in Parquet in another: the format is the handler's decision, not the repository's.

Like the `QueryExporter`, the exports **throw**: `QErrors.QueryFailed` when a source can't be materialized, `QErrors.Aborted` when aborted with `signal` (the signal of the export also stops the materialization), or the exporter's own errors. The temporary tables are dropped in all cases, and no file is written when a source fails. The `ttl` and cache of the statement apply as for `query()`.

`QueryExporter` also accepts a single Kysely `source` (see the [exporter guide](https://github.com/belgattitude/flowblade/blob/main/packages/sqlduck/README.md#export-a-kysely-query)); use a statement when the export joins several sources.

## Several queries on the same tables: `withTables`

A statement is one DuckDB query. When you need more (several queries on the same tables, a transaction, your own result shape), `withTables()` materializes the sources, gives you the tables, and drops them when your callback is done:

```typescript
const report = await cross.withTables(
  { sources: { users, orders }, signal },
  async ({ dsDuck, ref, tables }) => {
    const totals = await dsDuck.queryOrThrow(
      sql<{ total: number }>`SELECT sum(total) AS total FROM ${ref.orders}`
    );
    const top = await dsDuck.queryOrThrow(
      sql<{ name: string }>`SELECT name FROM ${ref.users} LIMIT 10`
    );
    return { totals: totals.data, top: top.data };
  }
);
```

The callback receives `{ dsDuck, ref, tables, signal }`. Like `stream()` and the exports, `withTables()` **throws**: `QErrors.QueryFailed` or `QErrors.Aborted` for the sources, or what your callback throws. It returns what the callback returns.

## Aborting

Pass a `timeout` in the options of `query()` and `stream()`, or an `AbortSignal`, which the exports and `withTables()` accept too:

```typescript
const result = await cross.query(salesByUser, {
  timeout: 30_000, // milliseconds, covers the sources and the DuckDB query
  signal: request.signal, // the first one to abort wins
});

if (result.error?.code === "ABORTED") {
  console.log("aborted:", result.error.cause); // the abort reason, ie: a TimeoutError
}
```

The abort stops the source streams (support depends on the datasource), the loads and the DuckDB query. The timeout replaces the default ones of the datasources. The temporary tables created so far are dropped.

When a source fails, the other ones are cancelled the same way, whether you pass a `signal` or not, and the sources not started are skipped. The error is the one of the source that failed. A load shared with another call (`cache`, `dedupeConcurrentLoads`) goes on as long as a call waits for it.

`kyselySource` cancels its query on the database (`"cancel query"`), when the dialect supports it, unless the `defaultOptions` of the datasource say otherwise. A datasource in a transaction only stops waiting (`"ignore query"`): with Postgres, a cancelled query fails its transaction. Set `inflightQueryAbortStrategy` to change it:

```typescript
kyselySource(dsPg, {
  query: (qb) => qb.selectFrom("user").select(["id", "name"]),
  schema: z.strictObject({ id: z.int32(), name: z.string() }),
  inflightQueryAbortStrategy: "ignore query", // only stop waiting
});
```

## Errors

| Situation | `query()` | `stream()`, exports, `withTables()` |
| --- | --- | --- |
| A source fails (down, invalid value...) | error result `QUERY_FAILED` | throws `QErrors.QueryFailed` |
| Aborted with `signal`, a `timeout` or the default one of a source | error result `ABORTED`, `cause` is the reason | throws `QErrors.Aborted`, `cause` is the reason |
| Your DuckDB query fails | error result `QUERY_FAILED` | what `dsDuck.stream` / the exporter throws |
| The `sql` function (or the `withTables` callback) throws | error result `QUERY_FAILED` (or `ABORTED` when aborted) | what it throws |
| No source, or an invalid alias | error result `QUERY_FAILED` | throws `QErrors.QueryFailed` |
| A statement built by another `CrossQuery` | error result `QUERY_FAILED` | throws an `Error` |

`queryOrThrow()` and `queryOneOrThrow()` throw the same `QErrors` as the other datasources (`QueryFailed`, `Aborted`, `NoResult`, `TooManyResults`), or the errors of your `onError`, `onNoResult` and `onTooManyResults` factories.

The message of a failing source names it: `Can't materialize source 'orders' into table _mat_orders_… - <cause>`.

## Lifecycle and cleanup

- Tables are named after their alias (`_mat_users_<random>`), which keeps logs and spans readable.
- A failed or aborted load drops every table created for the call.
- A cached table is kept until its `ttl` is over or it is invalidated, `close()` drops the cached tables of the instance.
- Cleanup is **best effort**: a failed `DROP TABLE` never replaces your result or error, and may leave a table behind.
- Dropping releases the memory: the tables of an in-memory storage give their memory back to DuckDB.
- The `debug` log of the `CrossQuery` logger (default `sqlduckDefaultLogtapeLogger`) reports each step, see [Steps in the meta and the logs](#steps-in-the-meta-and-the-logs).

## One instance per process: `getOrCreateCrossQuery`

The cache belongs to the `CrossQuery` instance. Frameworks may evaluate the module creating it several times (dev server hot reloads, API routes and pages bundled separately): each copy then has its own cache and loads the same tables again. `getOrCreateCrossQuery` saves the instance in `globalThis` under a key, and gives it back to every copy:

```typescript
import { getOrCreateCrossQuery } from "@flowblade/sqlduck/cross-query";

export const cross = getOrCreateCrossQuery("main", {
  duckdb: dsDuck,
  cache: { ttl: "5m" },
});
```

- Use **one `key` per `CrossQuery`** you need (per DuckDB connection or storage).
- The params apply **when the instance is created**, the ones of later calls are ignored (a warning is logged, once per datasource, when a later call passes another `duckdb` than the one the instance was created with: the first one is kept, use `close()` and `deleteCrossQuery(key)` to switch; pass `{ onCreate: (key, params) => … }` as third argument to be told when an instance is created, e.g. to log it): change them by restarting the process, or `await cross.close()` then `deleteCrossQuery("main")`.
- Build the sources (`kyselySource`) where you use them, not at module level: the datasource may not be ready yet when the module is evaluated.

## Limitations

- Sources are **Kysely select query builders** or [Databricks queries](#databricks-sources-databrickssource). Raw Kysely `sql` queries are not streamable by Kysely 0.29 (`KyselyDatasource.stream()` rejects them); they are expected to work with Kysely 0.30.
- `stream()` keeps the DuckDB connection busy until the iteration ends (see above).
- A statement is one DuckDB query: use `withTables()` for anything else.
- With `.kysely()`, the query is compiled with the Postgres dialect of Kysely: DuckDB specific syntax needs Kysely's `sql` tag or `.sql()`.
- The [cache](#caching-the-materialized-tables) is in-process, has no size limit, and isn't reloaded after a restart.
- `close()` detaches the scratch file, it doesn't delete it.
- Experimental: the API may change in a minor release.

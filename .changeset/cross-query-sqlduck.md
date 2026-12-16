---
"@flowblade/sqlduck": minor
---

Add `@flowblade/sqlduck/cross-query` (experimental): query data of **several databases together** with DuckDB. `CrossQuery` streams the queries of your datasources (postgres, mssql...) into temporary DuckDB tables, in memory or in a DuckDB file, runs one DuckDB query on them, then drops the tables whatever the outcome. See the [cross-query guide](https://github.com/belgattitude/flowblade/blob/main/packages/sqlduck/docs/cross-query.md).

Like Kysely, it separates **building** a query from **running** it. `CrossQuery` implements the `DatasourceInterface` of `@flowblade/core` (`query`, `queryOrThrow`, `queryOne`, `queryOneOrThrow`, `stream`, `getConnection`), its `queryBuilder` builds immutable **statements** and the `QueryExporter` exports them.

```typescript
import { sql } from "@flowblade/sql-tag";
import { CrossQuery, kyselySource } from "@flowblade/sqlduck/cross-query";
import * as z from "zod";

// dsPg and dsMssql are KyselyDatasource, dsDuck is a DuckdbDatasource
const cross = new CrossQuery({
  duckdb: dsDuck,
  cache: { ttl: "5m", pruneInterval: "1m" }, // pruneInterval is optional, unset by default
});

// 1. Build: no I/O, a repository can return it
const users = kyselySource(dsPg, {
  query: (qb) => qb.selectFrom("user").select(["id", "name"]),
  schema: z.strictObject({ id: z.int32(), name: z.string() }),
});
const orders = kyselySource(dsMssql, {
  query: (qb) => qb.selectFrom("order").select(["user_id", "total"]),
  schema: z.strictObject({ user_id: z.int32(), total: z.int32() }),
});

const salesByUser = cross.queryBuilder.with({ users, orders }).sql(
  ({ ref }) => sql<{ name: string; total: number }>`
      SELECT u.name, CAST(sum(o.total) AS INTEGER) AS total
      FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
      GROUP BY 1`
);

// 2. Run
const result = await cross.query(salesByUser, { signal });

if (result.error) {
  // "QUERY_FAILED", or "ABORTED" (cause: the abort reason); tables already dropped
} else {
  result.data; // { name: string; total: number }[]
  result.meta.getSpansByType("materialization"); // one span per source
}
```

- **Statements** (`cross.queryBuilder.with(sources).sql(build)`) are immutable. `.cache({ ttl })` returns a copy with a `ttl` for its runs and `compile()` returns the compiled source queries (SQL, parameters, cache keys). A statement can only be run by the `CrossQuery` that built it.
- **`.kysely()`** is an alternative to `.sql()` for building the final DuckDB query with Kysely's typed builder; source queries still run on their own datasources. The callback runs when the statement executes, after materialization. Its `db` only compiles with Kysely's Postgres dialect, DuckDB runs the generated SQL, and source aliases are replaced with generated table names. The optional `kysely` peer dependency is loaded only when a `.kysely()` statement executes. Inside the callback use Kysely's `sql` tag; `@flowblade/sql-tag` is for `.sql()`. An unknown table or column is a compile error, and a table/subquery alias or CTE named like a source is refused. Avoid inlined SQL literals containing placeholder-looking text such as `$1`, which can be mistaken for a parameter.

  ```typescript
  const salesByUser = cross.queryBuilder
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
    );
  ```

- **`cache.memory.compress`**: Cached tables kept in memory are uncompressed: `cache: { memory: { compress: true } }` on the `CrossQuery` checkpoints the database after each load of a cached source, which compresses its table. It is opt-in and costs about 30 ms plus 25 ms per million rows on each load (5 to 8% of the load for large tables) for a table about 2x smaller (10x on repetitive data, little on random values). Sources without `cache` and file or attached storage are unaffected.

- **Datasource methods** take a statement and the standard options (`name`, `signal`): `query()` never throws (`QUERY_FAILED`, `ABORTED`), `queryOrThrow()`, `queryOne()` and `queryOneOrThrow()` behave like the other datasources (error factories, `defaultOptions`), `stream()` throws while iterating.

  ```typescript
  const { data } = await cross.queryOrThrow(salesByUser);
  const top = await cross.queryOne(salesByUser);
  for await (const row of cross.stream(salesByUser, { signal })) {
    console.log(row);
  }
  ```

- **`withTables({ sources, signal }, async ({ dsDuck, ref, tables }) => ...)`** is the escape hatch when a single statement isn't enough (several DuckDB queries on the same tables, your own result). It throws like `stream()`.

- **`kyselySource(datasource, { query, schema })`** binds a query to the datasource running it: the query is built from the `queryBuilder` of that datasource, so a query can't be built for one database and run on another. Rows are typed from the query and checked against the zod schema.
- **Storage**: `"memory"` (default), `{ file }` (attached on first use, detached by `close()`, the file is kept) or `{ database, schema? }` (an already attached database).

  ```typescript
  const cross = new CrossQuery({
    duckdb: dsDuck,
    storage: { file: "/data/scratch.duckdb" },
  });
  try {
    await cross.query(statement);
  } finally {
    await cross.close();
  }
  ```

- **`close()`** closes immediately by default: the calls in progress are aborted and their tables dropped, the cached tables are dropped and an attached file is detached. `close({ graceful: true })` lets the calls in progress finish first (2 seconds, or `graceful: { timeout: "10s" }`), the ones still running after that are aborted. New calls are rejected while closing.

- **`strategy`** accepts any `LoadStrategy` (default `new ChunkAppenderStrategy()`), **`concurrency`** loads several sources at the same time (default `1`).

  ```typescript
  new CrossQuery({
    duckdb: dsDuck,
    strategy: new NativeChunkAppenderStrategy(),
    concurrency: 2,
  });
  ```

- **Exports**: give a statement as `source` to the `QueryExporter` (`toFile()`, `toObjectStorage()`, `toResponse()`: CSV, Parquet, Excel). The rows never go through JavaScript, the exporter throws (`QErrors.QueryFailed`, `QErrors.Aborted`) and the tables are dropped in all cases. The same statement can be consumed by `query()` in one handler and exported in another.

  ```typescript
  import { QueryExporter } from "@flowblade/sqlduck/export";

  const exporter = new QueryExporter({ datasource: dsDuck });

  await exporter.toFile({
    source: salesByUser,
    format: { type: "parquet" },
    file: "/data/exports/totals.parquet",
  });

  // As a download response
  return await exporter.toResponse({
    source: salesByUser,
    format: { type: "csv", header: true },
    filename: "sales.csv",
    signal: request.signal,
  });
  ```

- **Aborts** (`signal`) stop the source streams and the loads, and are reported as `ABORTED` with the abort reason as `cause`.

- **`cache`** on a source keeps its materialized table between calls, until the `ttl` is over or it is invalidated by `tags` or `namespace`. Concurrent calls share a single load, a table in use is never dropped, a failed load is not cached, and invalidating (or closing) while a source is loading doesn't keep what that load read. The `namespace` is required: it identifies the database the datasource reads from, and is part of the cache key (with the compiled query, its parameters and the schema). Each source has its own `ttl` and `tags`. The `ttl` comes from the statement (`.cache({ ttl })`: older tables are loaded again, and what the statement loads expires after it), else from the source, else from the `CrossQuery` (`cache: { ttl }`, so the sources only need a `namespace`). The cache lives in the process and has no size limit. The optional `cache.pruneInterval` periodically removes expired tables; it is unset by default and doesn't change the `ttl` freshness rule. A table in use is retained until its call finishes.

  ```typescript
  const users = kyselySource(dsPg, {
    query: (qb) => qb.selectFrom("user").select(["id", "name"]),
    schema: z.strictObject({ id: z.int32(), name: z.string() }),
    cache: { namespace: "pg-main", ttl: "10m", tags: ["users"] },
  });

  const statement = cross.queryBuilder.with({ users }).sql(/* ... */);

  await cross.query(statement); // loads
  await cross.query(statement); // served from the cache

  cross.cache.invalidate({ tags: ["users"] });
  cross.cache.prune(); // drop the expired tables now
  // Or set cache.pruneInterval on CrossQuery for periodic pruning.
  cross.cache.entries(); // list the cached tables: tableName, sourceDatabase, tags, loadedAt, loadTimeMs, expiresAt...

  // A statement can override the 5m CrossQuery default.
  const fresher = statement.cache({ ttl: "30s" });
  ```

- **`getOrCreateCrossQuery(key, params)`** returns the `CrossQuery` saved in `globalThis` under `key`, or creates and saves it. It keeps one instance (and one cache) when a framework evaluates the module more than once (dev hot reloads, routes bundled separately). `deleteCrossQuery(key)` forgets it. An optional `onCreate(key, params)` option is called once, when the instance is created, and a warning is logged when a later call passes another `duckdb` than the one the instance keeps.

  ```typescript
  export const cross = getOrCreateCrossQuery("main", { duckdb: dsDuck });
  ```

- **Every step is in the meta and the logs**, also when a call fails: `cross-query:attach` (file storage, first call), one `materialization` span per source with its `alias`, `sourceDatabase` (`kysely/pg`, `kysely/mssql`... detected from the datasource, or set with `kyselySource({ sourceDatabase })`) and `origin` (`loaded`, `cache-miss`, `cache-hit`, `cache-shared`), the `sql` span of the DuckDB query and `cross-query:cleanup` (tables dropped). The source queries are named after their alias in the datasource logs.

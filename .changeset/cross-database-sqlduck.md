---
"@flowblade/sqlduck": minor
---

Add `@flowblade/sqlduck/cross-database` (experimental): query data of **several databases together** with DuckDB. `CrossDatabase` streams the queries of your datasources (postgres, mssql...) into temporary DuckDB tables, in memory or in a DuckDB file, runs one DuckDB query on them, then drops the tables whatever the outcome. See the [cross-database guide](https://github.com/belgattitude/flowblade/blob/main/packages/sqlduck/docs/cross-database.md).

```typescript
import { sql } from "@flowblade/sql-tag";
import { CrossDatabase, kyselySource } from "@flowblade/sqlduck/cross-database";
import * as z from "zod";

// dsPg and dsMssql are KyselyDatasource, dsDuck is a DuckdbDatasource
const cross = new CrossDatabase({ duckdb: dsDuck });

const result = await cross.query({
  sources: {
    users: kyselySource(dsPg, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    }),
    orders: kyselySource(dsMssql, {
      query: (qb) => qb.selectFrom("order").select(["user_id", "total"]),
      schema: z.strictObject({ user_id: z.int32(), total: z.int32() }),
    }),
  },
  query: ({ dsDuck, ref }) =>
    dsDuck.query(sql<{ name: string; total: number }>`
      SELECT u.name, CAST(sum(o.total) AS INTEGER) AS total
      FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
      GROUP BY 1
    `),
});

if (result.error) {
  // "QUERY_FAILED", or "ABORTED" (cause: the abort reason); tables already dropped
} else {
  result.data; // { name: string; total: number }[]
  result.meta.getSpansByType("materialization"); // one span per source
}
```

- **`kyselySource(datasource, { query, schema })`** binds a query to the datasource running it: the query is built from the `queryBuilder` of that datasource, so a query can't be built for one database and run on another. Rows are typed from the query and checked against the zod schema.
- **Storage**: `"memory"` (default), `{ file }` (attached on first use, detached by `close()`, the file is kept) or `{ database, schema? }` (an already attached database).

  ```typescript
  const cross = new CrossDatabase({
    duckdb: dsDuck,
    storage: { file: "/data/scratch.duckdb" },
  });
  try {
    await cross.query({ sources, query });
  } finally {
    await cross.close();
  }
  ```

- **`strategy`** accepts any `LoadStrategy` (default `new ChunkAppenderStrategy()`), **`concurrency`** loads several sources at the same time (default `1`).

  ```typescript
  new CrossDatabase({
    duckdb: dsDuck,
    strategy: new NativeChunkAppenderStrategy(),
    concurrency: 2,
  });
  ```

- **`stream()`** is the streaming variant of `query()`: rows are yielded while DuckDB produces them, and the tables are dropped when the iteration ends (completion, `break` or error). It throws while iterating (`QErrors.QueryFailed`, `QErrors.Aborted`) like the datasources `stream()`. The DuckDB connection is busy until the iteration ends.

  ```typescript
  for await (const row of cross.stream({
    sources: { users, orders },
    query: ({ dsDuck, ref, signal }) =>
      dsDuck.stream(
        sql`SELECT * FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id`,
        { signal }
      ),
    signal: AbortSignal.timeout(30_000),
  })) {
    console.log(row);
  }
  ```

- **`toFile()`, `toObjectStorage()` and `toResponse()`** export a DuckDB query on the materialized tables with the `QueryExporter` (CSV, Parquet, Excel), the rows never go through JavaScript. They throw (`QErrors.QueryFailed`, `QErrors.Aborted`) like the exporter, and the tables are dropped in all cases.

  ```typescript
  const exported = await cross.toFile({
    sources: { users, orders },
    sql: ({ ref }) => sql`
      SELECT u.name, sum(o.total) AS total
      FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
      GROUP BY 1`,
    format: { type: "parquet" },
    file: "/data/exports/totals.parquet",
  });

  // As a download response
  return await cross.toResponse({
    sources: { users, orders },
    sql: ({ ref }) => sql`SELECT * FROM ${ref.users}`,
    format: { type: "csv", header: true },
    filename: "users.csv",
    signal: request.signal,
  });
  ```

- **Aborts** (`signal`) stop the source streams and the loads, and are reported as `ABORTED` with the abort reason as `cause`.

- **`cache`** on a source keeps its materialized table between calls, until the `ttl` is over or it is invalidated by `tags` or `namespace`. Concurrent calls share a single load, a table in use is never dropped, a failed load is not cached, and invalidating (or closing) while a source is loading doesn't keep what that load read. The `namespace` is required: it identifies the database the datasource reads from, and is part of the cache key (with the compiled query, its parameters and the schema). Each source has its own `ttl` and `tags`. The `ttl` comes from the call (`cache: { ttl }` on `query()`, `stream()` and the exports: older tables are loaded again, and what the call loads expires after it), else from the source, else from the `CrossDatabase` (`cache: { ttl }`, so the sources only need a `namespace`). The cache lives in the process and has no size limit.

  ```typescript
  const users = kyselySource(dsPg, {
    query: (qb) => qb.selectFrom("user").select(["id", "name"]),
    schema: z.strictObject({ id: z.int32(), name: z.string() }),
    cache: { namespace: "pg-main", ttl: "10m", tags: ["users"] },
  });

  await cross.query({ sources: { users }, query }); // loads
  await cross.query({ sources: { users }, query }); // served from the cache

  cross.cache.invalidate({ tags: ["users"] });
  cross.cache.prune(); // drop the expired tables
  cross.cache.entries(); // list the cached tables: tableName, sourceDatabase, tags, loadedAt, loadTimeMs, expiresAt...

  // default ttl, and a ttl for one call
  const cross = new CrossDatabase({ duckdb: dsDuck, cache: { ttl: "5m" } });
  await cross.query({ sources, cache: { ttl: "30s" }, query });
  ```

- **`getOrCreateCrossDatabase(key, params)`** returns the `CrossDatabase` saved in `globalThis` under `key`, or creates and saves it. It keeps one instance (and one cache) when a framework evaluates the module more than once (dev hot reloads, routes bundled separately). `deleteCrossDatabase(key)` forgets it.

  ```typescript
  export const cross = getOrCreateCrossDatabase("main", { duckdb: dsDuck });
  ```

- **Every step is in the meta and the logs**, also when a call fails: `cross-database:attach` (file storage, first call), one `materialization` span per source with its `alias`, `sourceDatabase` (`kysely/pg`, `kysely/mssql`... detected from the datasource, or set with `kyselySource({ sourceDatabase })`) and `origin` (`loaded`, `cache-miss`, `cache-hit`, `cache-shared`), the `sql` span of the DuckDB query and `cross-database:cleanup` (tables dropped). The source queries are named after their alias in the datasource logs.

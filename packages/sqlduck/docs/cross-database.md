# Cross-database queries

> ⚠️ **Experimental**: the API below may change in a minor release.

`CrossDatabase` (`@flowblade/sqlduck/cross-database`) lets you query data from **several databases together**, with DuckDB as the engine:

1. each source is a query on its own datasource (postgres, mssql, mysql...),
2. the rows are streamed into temporary DuckDB tables (in memory or in a DuckDB file),
3. you run **one DuckDB query** (joins, aggregations...) on those tables,
4. the temporary tables are dropped, whatever the outcome.

It supersedes `withMaterializedKyselyQuery` (deprecated): several sources, any datasource, file storage, a streaming variant and aborts reported as `ABORTED`.

## Contents

- [Quick start](#quick-start)
- [Binding a query to its datasource: `kyselySource`](#binding-a-query-to-its-datasource-kyselysource)
- [Memory or file storage](#memory-or-file-storage)
- [Load strategy and concurrency](#load-strategy-and-concurrency)
- [Streaming the result](#streaming-the-result)
- [Exporting the result](#exporting-the-result)
- [Aborting](#aborting)
- [Errors](#errors)
- [Lifecycle and cleanup](#lifecycle-and-cleanup)
- [Migrating from `withMaterializedKyselyQuery`](#migrating-from-withmaterializedkyselyquery)
- [Limitations](#limitations)

## Quick start

```typescript
import { DuckDBInstance } from "@duckdb/node-api";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import { KyselyDatasource } from "@flowblade/source-kysely";
import { sql } from "@flowblade/sql-tag";
import {
  CrossDatabase,
  kyselySource,
} from "@flowblade/sqlduck/cross-database";
import * as z from "zod";

// 1. The source databases, each one wrapped by a flowblade datasource
const dsPg = new KyselyDatasource<PgDB>({ connection: pgKysely });
const dsMssql = new KyselyDatasource<MssqlDB>({ connection: mssqlKysely });

// 2. The DuckDB where the sources are materialized and queried
const instance = await DuckDBInstance.create();
const dsDuck = new DuckdbDatasource({ connection: await instance.connect() });

// 3. Configure once...
const cross = new CrossDatabase({ duckdb: dsDuck });

// 4. ...query as often as needed
const result = await cross.query({
  sources: {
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
  },
  query: ({ dsDuck, ref }) =>
    dsDuck.query(sql<{ name: string; total: number }>`
      SELECT u.name, CAST(sum(o.total) AS INTEGER) AS total
      FROM ${ref.users} u
      JOIN ${ref.orders} o ON o.user_id = u.id
      GROUP BY 1
      ORDER BY 2 DESC
    `),
});

if (result.error) {
  // QError: a failed source or query ("QUERY_FAILED") or an abort ("ABORTED").
  // The temporary tables are already dropped.
  console.error(result.error.code, result.error.message);
} else {
  console.log(result.data); // { name: string; total: number }[]
  // One "materialization" span per source (ddl, affectedRows, timeMs, tableName),
  // then the sql span of the DuckDB query
  console.log(result.meta.getSpansByType("materialization"));
}
```

`query()` never throws: it returns a `QResult`, like the datasources.

The callback receives:

| Property | Type | Description |
| --- | --- | --- |
| `dsDuck` | `DuckdbDatasource` | The DuckDB datasource to run the query on |
| `ref` | `{ [alias]: SqlFragment }` | The materialized tables, ready to embed in the `sql` tag |
| `tables` | `{ [alias]: Table }` | The same tables as `Table` objects (`getFullName()`, `databaseName`...) |
| `signal` | `AbortSignal \| undefined` | The signal given to `query()`, forward it to `dsDuck.query` |

The keys of `ref` and `tables` come from the keys of `sources`: a typo is a compile error. The aliases must be valid DuckDB identifiers (letters, digits and underscores).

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

## Memory or file storage

By default, the temporary tables live in the current (usually in-memory) database of the DuckDB connection. For large materializations, use a file.

```typescript
// 1. In memory (default)
new CrossDatabase({ duckdb: dsDuck });
new CrossDatabase({ duckdb: dsDuck, storage: "memory" });

// 2. In a DuckDB file: attached on first use, detached by close()
const cross = new CrossDatabase({
  duckdb: dsDuck,
  storage: { file: "/data/scratch.duckdb" },
});
try {
  await cross.query({ sources, query });
} finally {
  await cross.close(); // detaches the file (the file itself is kept)
}

// 3. In a database you already attached yourself
await dsDuck.getConnection().run("ATTACH '/data/scratch.duckdb' AS scratch");
new CrossDatabase({
  duckdb: dsDuck,
  storage: { database: "scratch", schema: "staging" }, // the schema must already exist
});
```

- The tables are dropped after every call. Tables loaded in a file are checkpointed once loaded.
- `close()` only **detaches** a file attached by the `CrossDatabase`. The file is not deleted. It does nothing for `"memory"` and `{ database }`.
- `database` and `schema` must be valid, non-reserved DuckDB identifiers, otherwise the constructor throws.

## Load strategy and concurrency

```typescript
import { NativeChunkAppenderStrategy } from "@flowblade/sqlduck/loader";

const cross = new CrossDatabase({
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

## Streaming the result

`stream()` is the streaming variant of `query()`: rows are yielded while DuckDB produces them, instead of being all kept in memory.

```typescript
for await (const row of cross.stream({
  sources: { users, orders },
  query: ({ dsDuck, ref, signal }) =>
    dsDuck.stream(
      sql<{ name: string; total: number }>`
        SELECT u.name, o.total FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
      `,
      { signal }
    ),
  signal,
})) {
  console.log(row.name, row.total);
}
```

- The sources are materialized when the iteration starts. The tables are dropped when it ends, whatever the outcome: completion, `break` or an error thrown in the loop.
- Like the datasources `stream()`, it **throws** while iterating, it doesn't return a `QResult`: `QErrors.QueryFailed` when a source fails, `QErrors.Aborted` when aborted.
- Use `for await` (or call `iterator.return()`): the cleanup runs when the iteration ends. An iterator started and then abandoned keeps its tables and its connection busy.
- **The DuckDB connection is busy until the iteration ends.** DuckDB refuses another query on a connection while a stream is open (`Resource In Use Error`). Don't run another query on the same connection in the loop; open a second connection from the same DuckDB instance if you need to (it sees the same tables).

## Exporting the result

`toFile()`, `toObjectStorage()` and `toResponse()` export a DuckDB query on the materialized tables with the [`QueryExporter`](../README.md#export-a-query) (CSV, Parquet or Excel). The export is a DuckDB `COPY`: the rows never go through JavaScript. The tables are dropped once the export is done.

```typescript
const exported = await cross.toFile({
  sources: { users, orders },
  // a function of the materialized tables, returns a sql tag
  sql: ({ ref }) => sql`
    SELECT u.name, sum(o.total) AS total
    FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
    GROUP BY 1`,
  format: { type: "parquet" },
  file: "/data/exports/totals.parquet",
});

exported.rowCount; // rows written
```

The other options of the exporter are available (`format`, `mapQuery`, `selectColumns`, `signal`, `filename`, `url`...):

```typescript
// To an object storage (a DuckDB secret must give access to it)
await cross.toObjectStorage({
  sources: { users, orders },
  sql: ({ ref }) => sql`SELECT * FROM ${ref.users}`,
  format: { type: "parquet" },
  url: "az://container/2026/users.parquet",
});

// As a download response (ie: in a route handler)
return await cross.toResponse({
  sources: { users, orders },
  sql: ({ ref }) => sql`SELECT * FROM ${ref.users}`,
  format: { type: "csv", header: true },
  filename: "users.csv",
  selectColumns: { id: "User ID", name: "Name" },
  signal: request.signal,
});
```

Like the `QueryExporter`, these methods **throw**: `QErrors.QueryFailed` when a source can't be materialized, `QErrors.Aborted` when aborted with `signal`, or the exporter's own errors. The temporary tables are dropped in all cases, and no file is written when a source fails.

`QueryExporter` accepts a single Kysely `source` (see the [README](../README.md#export-a-kysely-query)); use these methods when the export joins several sources.

## Aborting

Pass an `AbortSignal` to `query()` and `stream()`:

```typescript
const result = await cross.query({
  sources,
  signal: AbortSignal.timeout(30_000),
  query: ({ dsDuck, ref, signal }) =>
    // forward the signal to cancel the DuckDB query too
    dsDuck.query(sql`SELECT count(*) FROM ${ref.users}`, { signal }),
});

if (result.error?.code === "ABORTED") {
  console.log("aborted:", result.error.cause); // the abort reason, ie: a TimeoutError
}
```

The signal stops the source streams (support depends on the datasource) and the loads, and is given to your callback. The temporary tables created so far are dropped.

## Errors

| Situation | `query()` | `stream()` |
| --- | --- | --- |
| A source fails (down, invalid value...) | error result `QUERY_FAILED` | throws `QErrors.QueryFailed` |
| Aborted with `signal` | error result `ABORTED`, `cause` is the reason | throws `QErrors.Aborted`, `cause` is the reason |
| Your DuckDB query fails | the error result of `dsDuck.query` | what `dsDuck.stream` throws |
| No source, or an invalid alias | error result `QUERY_FAILED` | throws `QErrors.QueryFailed` |

The message of a failing source names it: `Can't materialize source 'orders' into table _mat_orders_… - <cause>`.

## Lifecycle and cleanup

- Tables are named after their alias (`_mat_users_<random>`), which keeps logs and spans readable.
- A failed or aborted load drops every table created for the call.
- Cleanup is **best effort**: a failed `DROP TABLE` never replaces your result or error, and may leave a table behind.
- Dropping releases the memory: the tables of an in-memory storage give their memory back to DuckDB.
- The `debug` log of the `CrossDatabase` logger (default `sqlduckDefaultLogtapeLogger`) reports each materialized source with its row count and timing.

## Migrating from `withMaterializedKyselyQuery`

```typescript
// Before
const result = await withMaterializedKyselyQuery({
  duckConn: conn,
  database: "scratch",
  schema: "staging",
  table: new KyselyQueryWithZodSchema({
    query: db.selectFrom("user").select(["id", "name"]),
    schema: z.strictObject({ id: z.int32(), name: z.string() }),
  }),
  query: ({ dsDuck, table }) =>
    dsDuck.query(sql`SELECT * FROM ${sql.raw(table.getFullName())}`),
});

// After
const dsSource = new KyselyDatasource<DB>({ connection: db });
const cross = new CrossDatabase({
  duckdb: conn,
  storage: { database: "scratch", schema: "staging" },
});
const result = await cross.query({
  sources: {
    users: kyselySource(dsSource, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    }),
  },
  query: ({ dsDuck, ref }) => dsDuck.query(sql`SELECT * FROM ${ref.users}`),
});
```

Differences to know:

- The source goes through a flowblade datasource (wrap an existing Kysely instance with `new KyselyDatasource({ connection: db })`).
- Aborts are reported as `ABORTED` (`QUERY_FAILED` before).
- The default load strategy is `new ChunkAppenderStrategy()` (2048 rows per chunk), as for the `QueryExporter`.

## Limitations

- Sources are **Kysely select query builders**. Raw `sql` queries are not streamable by Kysely 0.29 (`KyselyDatasource.stream()` rejects them); they are expected to work with Kysely 0.30.
- `stream()` keeps the DuckDB connection busy until the iteration ends (see above).
- `close()` detaches the scratch file, it doesn't delete it.
- Experimental: the API may change in a minor release.

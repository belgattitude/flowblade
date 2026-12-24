# Upgrade guide: @flowblade/sqlduck

Breaking changes and how to migrate, by version. See the [CHANGELOG](./CHANGELOG.md) for all changes.

## 0.65.0

### Upgrade `@flowblade/source-duckdb` at the same time

This version needs `@flowblade/source-duckdb` `^0.48.0`. If your app stays on an older one, two copies are installed. They don't share the locks of a DuckDB connection: a load or a cleanup can run in the middle of a transaction of your datasource.

**Migrate**: if `@flowblade/source-duckdb` is in your `package.json`, upgrade it to `0.48.0`. `DuckdbConnectionManager` has a new import path, see its [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/source-duckdb/UPGRADE.md#new-import-path-for-the-connections).

## 0.62.0

### `storage: { file }` of `CrossQuery` is removed

Use a directory instead. Each table has its own temporary database in it, removed with the table: no file stays on disk, and several processes can use the same directory.

```diff
- new CrossQuery({ duckdb, storage: { file: "/data/scratch.duckdb" } });
+ new CrossQuery({ duckdb, storage: { directory: "/data/scratch" } });
```

**Migrate**: replace `file` with `directory`, then delete the old file. If you read the tables of this file yourself, attach it and use `storage: { database }`.

## 0.61.0

### `CrossQuery` calls load their sources before taking a connection

With a `DuckdbConnectionManager`, only the DuckDB query of a call counts in `maxConnections`. Up to `maxLoadingConnections` calls now load their sources at the same time, a new option of the manager: `16` by default, or `maxConnections` when it's higher.

- The other databases can receive more queries at the same time: up to `maxLoadingConnections` × the `concurrency` of the `CrossQuery`.
- The tables of more calls can be in memory at the same time.
- The inserts of the loaded rows aren't limited by `maxConnections` any more, but by `maxLoadingConnections`.
- The meta of a result has two `cross-query:acquire` spans: before the loads, then before the DuckDB query.

**Migrate**: nothing to do, unless your sources are large or your databases can't take more queries. Then lower `maxLoadingConnections` on the manager. If you raised `maxConnections` because of slow sources, you can lower it again.

### A load fails after 10 minutes without a row

It was 2 hours: the `idleTimeoutMs` of the DuckDB connection is now 10 minutes by default. It applies to a source of `CrossQuery` or to rows given to the loader, when nothing comes for this time. With a `DuckdbConnectionManager`, it also applies to a `CrossQuery` call waiting for the load of another one, even if its rows keep coming.

**Migrate**: if your source queries take longer than that, raise `idleTimeoutMs` in the constructor of the `DuckdbDatasource` or of the `DuckdbConnectionManager`.

### Timeouts that contradict each other are refused

They now throw a `RangeError`, the longer one was silently ignored:

- `cross.stream()`: an `idleTimeoutMs` longer than the one of the DuckDB connection (10 minutes by default), `Infinity` included. **Migrate**: raise it too, in the constructor of the `DuckdbDatasource` or of the `DuckdbConnectionManager`.
- `toResponse()`: an `idleTimeoutMs` longer than the `maxStreamTimeMs` set with it. **Migrate**: raise `maxStreamTimeMs`, or remove `idleTimeoutMs`. `Infinity` is still accepted.

## 0.60.0

### `createDuckKysekyQueryBuilder` is renamed

The name had a typo. The previous one still works, but is deprecated. **Migrate**: use `createDuckKyselyQueryBuilder`.

## 0.59.0

### The reserved keywords follow DuckDB 2.0.1

`duckReservedKeywords`, and the identifiers validated by `@flowblade/sqlduck/zod` and `@flowblade/sqlduck/valibot` (names of tables, schemas and database aliases), now match the keywords DuckDB refuses without quotes:

- **Refused now**: `ANTI`, `ASOF`, `AT`, `AUTHORIZATION`, `BINARY`, `BY`, `COLLATION`, `CONCURRENTLY`, `DESCRIBE`, `FREEZE`, `FULL`, `GLOB`, `LAMBDA`, `PIVOT`, `PIVOT_LONGER`, `PIVOT_WIDER`, `POSITIONAL`, `QUALIFY`, `SEMI`, `SHOW`, `SUMMARIZE`, `TABLESAMPLE`, `UNPACK`, `UNPIVOT`. DuckDB already failed on them with a parser error.
- **Accepted now**: `CURRENT_CATALOG`, `CURRENT_DATE`, `CURRENT_ROLE`, `CURRENT_SCHEMA`, `CURRENT_TIME`, `CURRENT_TIMESTAMP`, `CURRENT_USER`, `EXISTS`, `EXTRACT`, `GRANT`, `IF`, `LOCALTIME`, `LOCALTIMESTAMP`, `ROW`, `SESSION_USER`.

**Migrate**: nothing to do, unless you use the list or the schemas for names that you quote yourself. A name like `show` is then refused: validate it with your own schema.

## 0.56.0

### `QueryExporter` needs a query of the `sql` tag

The query given as `sql`, or returned by `mapQuery`, is compiled for DuckDB. An object built by hand with `text` and `values`, or a query of an older `@flowblade/sql-tag`, fails with `compile is not a function`. The types already required a `SqlTag`.

**Migrate**: write the query with `sql` from `@flowblade/sql-tag` or `@flowblade/source-duckdb`, and upgrade the Flowblade packages together. See the [sql-tag upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/sql-tag/UPGRADE.md#070) for the other changes of the tag.

## 0.51.0

### Kysely materialization uses the default `ChunkAppenderStrategy`

`withMaterializedKyselyQuery` and the Kysely sources of `QueryExporter` used a `ChunkAppenderStrategy` of 1024 rows per chunk (flushed every 102,400 rows). They now use `new ChunkAppenderStrategy()`: 2048 rows per chunk, flushed every 204,800 rows, and accept a `strategy` option (`withMaterializedKyselyQuery({ strategy })`, `materialization: { strategy }` for the exporter).

**Migrate**: nothing to do, unless you rely on the chunk size of the Kysely stream. To keep the previous behavior:

```typescript
new ChunkAppenderStrategy({ chunkSize: 1024, flushEveryRows: 102_400 });
```

### `withMaterializedKyselyQuery` is deprecated

Use `CrossQuery` from `@flowblade/sqlduck/cross-query`. The function keeps working; see the [CrossQuery guide](https://flowblade.pages.dev/docs/sqlduck/cross-query) for its API.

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
const cross = new CrossQuery({
  duckdb: conn,
  storage: { database: "scratch", schema: "staging" },
});
const statement = cross.queryBuilder
  .with({
    users: kyselySource(dsSource, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    }),
  })
  .sql(({ ref }) => sql`SELECT * FROM ${ref.users}`);
const result = await cross.query(statement);
```

The source now goes through a flowblade datasource, so wrap the existing Kysely instance with `new KyselyDatasource({ connection: db })`. Aborts are reported as `ABORTED` rather than `QUERY_FAILED`, and the default load strategy is `new ChunkAppenderStrategy()` (2048 rows per chunk), as for `QueryExporter`.

## 0.50.0

### `SqlDuck` and `toTable` are removed

`SqlDuck` only had the `toTable` method, deprecated since 0.44.0. The `SqlDuck` class and the `SqlDuckParams`, `ToTableParams`, `OnChunkAppendedCb` and `OnChunkAppendedStats` types are removed.

**Migrate**: use `DuckTableLoader` (`@flowblade/sqlduck/loader`), see the [`toTable` to `DuckTableLoader` migration table](#from-sqlducktotable-to-ducktableloader) below (0.44.0). Remember that the frequencies are counted in **rows** instead of chunks.

```typescript
// Before
await new SqlDuck({ conn }).toTable({ table, schema, rowStream });

// After
import { DuckTableLoader } from "@flowblade/sqlduck/loader";

await new DuckTableLoader({ conn }).load({ table, schema, rows: rowStream });
```

### `PreparedInsertStrategy` inserts 2048 rows per statement by default

`PreparedInsertStrategy` now inserts each chunk with a single `INSERT ... SELECT unnest(...)` statement (about 6x faster on simple columns), and its default `chunkSize` goes from `256` to `2048`.

A statement is atomic, so when a value or a row fails, the rows of the previous statements are kept and the ones of the failing statement are not. With the new default, up to 2048 rows (instead of 256) can be lost in the failing statement.

**Migrate**: nothing to do unless you rely on the number of rows kept after a failure, or on `progress: { intervalMs: 0 }` (one report per chunk) being called every 256 rows: pass `chunkSize: 256` to keep the previous behavior.

```typescript
new PreparedInsertStrategy({ chunkSize: 256 });
```

Conflicts (`onConflict`) behave as before: when several rows of the same statement share a key, DuckDB keeps the first one with both `"ignore"` and `"replace"`.

## 0.47.0

No breaking change: `duckdbCollate` and `duckMeta()` are additions. One thing to know:

### `.meta()` values are now type-checked

`duckdbType`, `duckdbCollate` and `primaryKey` are typed in zod's `.meta()`. A `duckdbType` that was not supported already threw when creating the table, it is now also a compile error.

**Advice**: wrap your table schema meta in `duckMeta()` (`@flowblade/sqlduck/zod`). Zod accepts any other key in `.meta()`, so a typo like `duckdbColate` is silently ignored, `duckMeta()` turns it into a compile error. It also rejects a `duckdbCollate` on a non `VARCHAR` `duckdbType`. It returns its argument unchanged, so adopting it changes nothing at runtime.

```typescript
import { duckMeta } from "@flowblade/sqlduck/zod";

const schema = z.object({
  id: z.int32().meta(duckMeta({ primaryKey: true })),
  name: z.string().meta(duckMeta({ duckdbCollate: "NOCASE" })),
  price: z.number().meta(duckMeta({ duckdbType: "DECIMAL(10,2)" })),
});
```

## 0.46.0

No breaking change: `QueryExporter` (`@flowblade/sqlduck/export`) and `DuckSecretsManager` are additions, see [#1525](https://github.com/belgattitude/flowblade/pull/1525). A few things to know when adopting them:

### `@flowblade/sqlduck/export` types reference Kysely

`QueryExporter` accepts a Kysely query as `source`, so the types of the `@flowblade/sqlduck/export` entry import the types of `kysely`, an optional peer dependency. There is no runtime import: exporting DuckDB queries (`sql`) works without `kysely`.

**Migrate**: nothing to do when `kysely` is installed or when `skipLibCheck` is enabled. Otherwise install `kysely` (ie: `pnpm add -D kysely`) or enable `skipLibCheck` in your tsconfig.

### Exports to a response need their body to be read

`toResponse()` exports to a temporary file, removed when the body is fully read, cancelled or aborted. A body left unread for `idleTimeoutMs` (60 seconds by default) fails and its file is removed.

**Migrate**: nothing to do when the `Response` is returned to the client. Raise `idleTimeoutMs` when clients may stall for longer between two reads.

### Extensions are installed on first use

The Excel format and the object storage urls install and load a DuckDB extension the first time they are used (`excel`, `azure` or `httpfs`), which needs network access.

**Migrate**: in an environment without network access, install the extensions beforehand (ie: in the docker image).

```typescript
import { DuckExtensionsManager } from "@flowblade/sqlduck";

const extensions = new DuckExtensionsManager(conn);
await extensions.install("azure");
await extensions.load("azure");
```

## 0.45.0

### DuckDB 1.x is no longer supported

The `@duckdb/node-api` peer dependency is now `^2.0.0-r.1` (was `^1.5.6-r.1 || ^2.0.0-r.1`).

**Migrate**: upgrade `@duckdb/node-api` to 2.x (ie: `pnpm add @duckdb/node-api@^2.0.0-r.1`). Error messages changed in DuckDB 2.0 (ie: "Resource In Use Error:" rather than "Binder Error:" for an already attached database file), check code matching on them.

## 0.44.0

### `toTable` no longer accepts `preserveInsertionOrder`

It used a plain `SET`, which DuckDB applies to every connection of the instance, not only the one running the load.

**Migrate**: wrap the call with `DuckSettingsManager.withSessionSettings`, the setting is changed for that connection only and restored afterwards, even when the load fails.

```typescript
import { DuckSettingsManager } from "@flowblade/sqlduck";

// Before
await sqlDuck.toTable({
  table,
  schema,
  rowStream,
  preserveInsertionOrder: false,
});

// After
await new DuckSettingsManager(conn).withSessionSettings(
  { preserve_insertion_order: false },
  () => sqlDuck.toTable({ table, schema, rowStream })
);
```

### From `SqlDuck.toTable` to `DuckTableLoader`

`toTable` is deprecated, use the new `DuckTableLoader` (`@flowblade/sqlduck/loader`). `toTable` kept working by delegating to the loader, until it was removed in 0.50.0.

**Migrate**: the frequencies are now counted in **rows** instead of chunks, multiply them by the chunk size (2048 by default).

| `toTable` | `DuckTableLoader` |
| --- | --- |
| `new SqlDuck({ conn, logger })` | `new DuckTableLoader({ conn, logger, strategy })` |
| `rowStream` | `rows` |
| `createOptions.create` | `mode`: `CREATE` → `"create"`, `CREATE_OR_REPLACE` → `"createOrReplace"`, `IF_NOT_EXISTS` → `"createIfNotExists"` |
| `chunkSize` | `new ChunkAppenderStrategy({ chunkSize })` |
| `flushSyncFrequency` (chunks) | `new ChunkAppenderStrategy({ flushEveryRows })` (rows) |
| `autoCheckpoint` | `checkpoint.onComplete` |
| `checkpointChunksFrequency` (chunks) | `checkpoint.everyRows` (rows) |
| `onChunkAppended` | `progress.onProgress` |
| `onChunkAppendedFrequency` (chunks) | `progress.everyRows` (rows) or `progress.intervalMs` |
| `preserveInsertionOrder` | removed, see above |
| `signal` | unchanged |
| `ToTableResult` | `LoadResult`, same fields plus `strategy` and `mode` |
| `OnChunkAppendedCb`, `OnChunkAppendedStats` | `OnLoadProgressCb`, `LoadProgress` (`timeMs` is now `intervalMs`) |

```typescript
// Before
import { SqlDuck } from "@flowblade/sqlduck";

const result = await new SqlDuck({ conn }).toTable({
  table: new Table({ name: "user", database: "mydb" }),
  schema: userSchema,
  rowStream: getUserRows(),
  chunkSize: 2048,
  flushSyncFrequency: 100, // chunks
  checkpointChunksFrequency: 100, // chunks
  onChunkAppendedFrequency: 10, // chunks
  onChunkAppended: ({ totalRows, timeMs, rowsPerSecond }) => {
    console.log(`${totalRows} rows, ${rowsPerSecond} rows/s over ${timeMs}ms`);
  },
  createOptions: { create: "CREATE_OR_REPLACE" },
});

// After
import {
  ChunkAppenderStrategy,
  DuckTableLoader,
} from "@flowblade/sqlduck/loader";

const result = await new DuckTableLoader({
  conn,
  strategy: new ChunkAppenderStrategy({
    chunkSize: 2048, // the default
    flushEveryRows: 204_800, // the default: 100 chunks of 2048 rows
  }),
}).load({
  table: new Table({ name: "user", database: "mydb" }),
  schema: userSchema,
  rows: getUserRows(),
  mode: "createOrReplace",
  checkpoint: { everyRows: 204_800 },
  progress: {
    everyRows: 20_480, // or intervalMs: 1000, the default
    onProgress: ({ totalRows, intervalMs, rowsPerSecond }) => {
      console.log(
        `${totalRows} rows, ${rowsPerSecond} rows/s over ${intervalMs}ms`
      );
    },
  },
});
```

Behavior changes to be aware of:

- **Default mode**: both default to `"create"` (`CREATE TABLE`, fails if the table exists).
- **Checkpoint once loaded**: `autoCheckpoint` defaults to `true` and throws without `table.databaseName`. `checkpoint.onComplete` defaults to `true` only when the table database is stored in a file, detected with or without `table.databaseName`. Set `checkpoint: { onComplete: true }` to keep forcing it.
- **Progress**: without `everyRows`, `onProgress` is called every `intervalMs` (1000ms by default), not after each chunk. It is also called once at the end with the total, when the last rows were not reported yet.
- **Existing tables**: with `"createIfNotExists"` and the new `"append"` mode, an existing table must have the schema columns in the same order, otherwise `load` fails before loading anything.
- **Other strategies**: `RowAppenderStrategy` reports the row and column of a failing value, `PreparedInsertStrategy` supports upserts (`onConflict: "ignore" | "replace"`).

See the [documentation](https://flowblade.pages.dev/docs/sqlduck/load) of the loader.

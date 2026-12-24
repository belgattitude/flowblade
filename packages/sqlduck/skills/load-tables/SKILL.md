---
name: load-tables
description: >
  Use when putting rows into a DuckDB table from Node.js, Bun or Deno with @flowblade/sqlduck: DuckTableLoader, copying a query of Postgres, SQL Server or another database into DuckDB, loading an API, an array or a generator, choosing the Zod types of the columns (dates, bigint, decimals, JSON), upserts, append, progress, or a load that fails or is slow. To join several databases, use cross-query. To write a CSV, Parquet or Excel file, use export-results.
license: MIT
metadata:
  purpose: "Create a DuckDB table from a Zod schema and load rows into it."
  type: core
  library: "@flowblade/sqlduck"
sources:
  - belgattitude/flowblade:docs/content/docs/sqlduck/load.mdx
  - belgattitude/flowblade:docs/content/docs/sqlduck/load-options.mdx
  - belgattitude/flowblade:docs/content/docs/sqlduck/schema-types.mdx
  - belgattitude/flowblade:docs/content/docs/sqlduck/strategies.mdx
  - belgattitude/flowblade:packages/sqlduck/src/loader/**
---

# Load rows into a DuckDB table

`DuckTableLoader` creates a table from a Zod schema and streams rows into it. Don't write `CREATE TABLE` and `INSERT` statements by hand, and don't use the DuckDB appender directly: the loader does both, faster, and converts the values.

## Setup

```bash
pnpm add @flowblade/sqlduck @flowblade/source-duckdb @duckdb/node-api zod
```

```typescript
import { DuckDBInstance } from "@duckdb/node-api";
import { Table } from "@flowblade/sqlduck";
import { DuckTableLoader } from "@flowblade/sqlduck/loader";
import * as z from "zod";

const instance = await DuckDBInstance.create(); // in memory, or a file path
const conn = await instance.connect();
const loader = new DuckTableLoader({ conn });

const userSchema = z.object({
  id: z.int32().meta({ primaryKey: true }),
  name: z.string(),
  email: z.nullable(z.string()),
});

const result = await loader.load({
  table: new Table({ name: "user" }),
  schema: userSchema,
  rows: [{ id: 1, name: "Ada", email: null }],
});

console.log(`${result.totalRows} rows in ${result.timeMs}ms`);
```

- `Table` comes from `@flowblade/sqlduck`, the loader and its strategies from `@flowblade/sqlduck/loader`.
- The loader takes a DuckDB **connection** (`conn`), not a datasource.
- `rows` is an array, a generator, or any async iterable.

## Choose the type of the columns

| Values | Zod type | DuckDB type |
| --- | --- | --- |
| Integer, 32 bits | `z.int32()` | `INTEGER` |
| Larger integer, as `number` | `z.int()` | `BIGINT` |
| `bigint` | `zodCodecs.bigintToString` | `BIGINT` |
| Number with decimals | `z.float64()` | `DOUBLE` |
| Exact amount, ie: a price | `z.number().multipleOf(0.01)` | `DECIMAL(18,2)` |
| Text | `z.string()` | `VARCHAR` |
| `Date` | `zodCodecs.dateToString` | `TIMESTAMP_MS` |
| ISO datetime string | `z.iso.datetime()` | `TIMESTAMP_MS` |
| `"YYYY-MM-DD"` string | `z.iso.date()` | `DATE` |
| UUID | `z.uuid()` | `UUID` |
| Fixed list of strings | `z.enum(["a", "b"])` | `ENUM` |
| List | `z.array(z.string())` | `VARCHAR[]` |
| Nested object | `z.strictObject({ ... })` | `STRUCT` |
| Any type per row | `zodCodecs.variant` | `VARIANT` |

`zodCodecs` comes from `@flowblade/sqlduck`. Add `.meta({ primaryKey: true })` for a primary key, `.meta({ duckdbType: "DECIMAL(10,2)" })` to force a type, and wrap with `z.nullable()` when the value can be `null`.

## Copy a query of another database

`stream()` of a flowblade datasource is an async iterable. Give it as `rows`: the rows are never all in memory.

```typescript
import type { KyselyDatasource } from "@flowblade/source-kysely";
import { Table, zodCodecs } from "@flowblade/sqlduck";
import type { DuckTableLoader } from "@flowblade/sqlduck/loader";
import * as z from "zod";

type DB = { order: { id: number; amount: number; created_at: Date } };

export const copyOrders = async (
  ds: KyselyDatasource<DB>,
  loader: DuckTableLoader
) => {
  const query = ds.queryBuilder
    .selectFrom("order")
    .select(["id", "amount", "created_at"]);

  return await loader.load({
    table: new Table({ name: "orders" }),
    schema: z.object({
      id: z.int32().meta({ primaryKey: true }),
      amount: z.float64(),
      created_at: zodCodecs.dateToString,
    }),
    rows: ds.stream(query),
    mode: "createOrReplace",
  });
};
```

To clean the rows, use an async generator between both: `for await (const row of ds.stream(query)) yield { ...row, name: row.name.trim() };`

## Load into a table that exists

| `mode`                | The table exists | It doesn't |
| --------------------- | ---------------- | ---------- |
| `"create"` (default)  | Fails            | Creates it |
| `"createOrReplace"`   | Replaces it      | Creates it |
| `"createIfNotExists"` | Adds the rows    | Creates it |
| `"append"`            | Adds the rows    | Fails      |

To add rows, the table must have the columns of the schema, with the same names and in the same order.

To update the rows already there (upsert), use `PreparedInsertStrategy` and a primary key. The default strategy fails on a key that exists.

```typescript
import { Table } from "@flowblade/sqlduck";
import {
  DuckTableLoader,
  PreparedInsertStrategy,
} from "@flowblade/sqlduck/loader";
import * as z from "zod";

const loader = new DuckTableLoader({
  conn,
  strategy: new PreparedInsertStrategy({ onConflict: "replace" }), // or "ignore"
});

await loader.load({
  table: new Table({ name: "user" }),
  schema: z.object({
    id: z.int32().meta({ primaryKey: true }),
    name: z.string(),
  }),
  rows: [{ id: 1, name: "Ada Lovelace" }],
  mode: "createIfNotExists",
});
```

When two rows of one load have the same key, remove the duplicates first: the first one may win, not the last.

## Common mistakes

### CRITICAL: a failed load keeps a part of the rows

`load()` throws, but the table and some rows stay. To keep nothing, load in a transaction of a datasource on the same connection:

```typescript
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import { Table } from "@flowblade/sqlduck";
import { DuckTableLoader } from "@flowblade/sqlduck/loader";
import * as z from "zod";

const loader = new DuckTableLoader({ conn });
const ds = new DuckdbDatasource({ connection: conn });

await ds.transactionOrThrow(async () => {
  await loader.load({
    table: new Table({ name: "user" }),
    schema: z.object({ id: z.int32() }),
    rows: [{ id: 1 }],
  });
});
```

### HIGH: `z.bigint()` and `z.date()` throw

Use `zodCodecs.bigintToString` and `zodCodecs.dateToString`.

### HIGH: `z.number()` is an integer column

It creates a `BIGINT`, and the load fails on `2.5`. Use `z.float64()`, or `z.number().multipleOf(0.01)` for an exact decimal.

### HIGH: `.optional()` isn't nullable

The column stays `NOT NULL`. Use `z.nullable(z.string())` or `.nullish()`.

### HIGH: the Zod checks don't run on the rows

The schema gives the types of the columns and converts the values. `.min(1)`, `z.email()` or `.refine()` aren't checked: validate the rows before when you need it.

### MEDIUM: a datasource with a `DuckdbConnectionManager` has no connection

`ds.getConnection()` throws. Hold a connection for the load:

```typescript
import type { DuckdbDatasource } from "@flowblade/source-duckdb";
import { Table } from "@flowblade/sqlduck";
import { DuckTableLoader } from "@flowblade/sqlduck/loader";
import * as z from "zod";

export const loadIds = async (ds: DuckdbDatasource, ids: number[]) =>
  await ds.withConnection(async (held) => {
    const loader = new DuckTableLoader({ conn: held.getConnection() });
    return await loader.load({
      table: new Table({ name: "selected_id" }),
      schema: z.object({ id: z.int32() }),
      rows: ids.map((id) => ({ id })),
      mode: "createOrReplace",
    });
  });
```

## When a load fails or is slow

- **Which row is wrong?** Load once with `new RowAppenderStrategy()`: the error gives the row and the column. It's about 5 times slower, so switch back after.
- **Too slow?** Keep the default strategy, and look at the source first. The experimental `NativeChunkAppenderStrategy` is up to 2 times faster.
- **A slow disk (NFS)?** Raise `write_buffer_row_group_count` for the load: `new DuckSettingsManager(ds).withSessionSettings({ write_buffer_row_group_count: 15 }, async (pinned) => { ... })`. In the callback, create the loader with `conn: pinned.getConnection()`: on another connection, the settings are silently ignored.
- **Follow it, or stop it:** `progress: { onProgress: ({ totalRows }) => { ... } }`, and `signal: AbortSignal.timeout(60_000)`.
- The error of the source or of the value is the `cause` of the error of `load()`.

## Check the result

- `result.createTableDDL` has the `CREATE TABLE` statement: check the types and the `NOT NULL` of the columns.
- `result.totalRows` is the number of rows loaded.

## When you upgrade the package

The package is in `0.x`: **a minor version can have breaking changes**. Two files in `node_modules/@flowblade/sqlduck/` tell what changed:

- `UPGRADE.md`: the breaking changes by version, and how to migrate. A version without any isn't in it.
- `CHANGELOG.md`: all the changes of every release, the newest first. It's long: only read the versions you need.

Before you change the version, note the installed one. After the install, read **every** version between the old and the new one in `UPGRADE.md`, do its **Migrate** steps, then the same versions in `CHANGELOG.md`. Some changes compile but behave differently, ie: a new default timeout: don't rely on the type check only. This skill describes the installed version: trust it over what you remember.

`@flowblade/source-duckdb`, `@flowblade/source-kysely` and `@flowblade/sql-tag` have the same two files.

Reference: [loader](https://flowblade.pages.dev/docs/sqlduck/load), [options](https://flowblade.pages.dev/docs/sqlduck/load-options), [all the types](https://flowblade.pages.dev/docs/sqlduck/schema-types), [strategies](https://flowblade.pages.dev/docs/sqlduck/strategies).

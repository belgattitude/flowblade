---
name: export-results
description: >
  Use when writing the result of a query to a CSV, Parquet or Excel (XLSX) file, an object storage (S3, Azure, GCS, R2), an HTTP download or a DuckDB table with @flowblade/sqlduck: QueryExporter, toFile, toResponse, toObjectStorage, toTable, exporting a query of Postgres or SQL Server through DuckDB, renaming the exported columns, or a download route in Next.js, Hono or Express. To put rows into DuckDB, use load-tables.
license: MIT
metadata:
  purpose: "Export a DuckDB, Kysely or CrossQuery query to a file, a storage, a response or a table."
  type: core
  library: "@flowblade/sqlduck"
sources:
  - belgattitude/flowblade:docs/content/docs/sqlduck/export.mdx
  - belgattitude/flowblade:docs/content/docs/sqlduck/managers.mdx
  - belgattitude/flowblade:packages/sqlduck/src/export/**
---

# Export the result of a query

`QueryExporter` writes with the `COPY` of DuckDB: the rows never go through JavaScript. Don't fetch the rows to build a CSV or an Excel file by hand, and don't write a `COPY` statement yourself.

## Setup

```bash
pnpm add @flowblade/sqlduck @flowblade/source-duckdb @duckdb/node-api
```

```typescript
import { DuckDBInstance } from "@duckdb/node-api";
import { DuckdbDatasource, sql } from "@flowblade/source-duckdb";
import { QueryExporter } from "@flowblade/sqlduck/export";

const instance = await DuckDBInstance.create();
const conn = await instance.connect();
const exporter = new QueryExporter({
  datasource: new DuckdbDatasource({ connection: conn }),
});

const file = await exporter.toFile({
  sql: sql`SELECT id, name FROM user WHERE active = ${true}`,
  format: { type: "parquet" },
  file: "/data/exports/users.parquet",
});

console.log(`${file.rowCount} rows, ${file.sizeBytes} bytes`);
```

- The exporter takes a `datasource`, not a connection.
- Write the query with the `sql` tag: a value in `${}` is a parameter, never a part of the SQL.
- The directory of `file` must exist. An existing file is replaced once the export is complete.
- Every method **throws** when it fails. There is no `error` to check in the result.

## Choose the method

| The result goes to         | Method                                 |
| -------------------------- | -------------------------------------- |
| A local file               | `toFile({ file })`                     |
| S3, Azure, GCS or R2       | `toObjectStorage({ url })`             |
| The browser, as a download | `toResponse({ filename })`             |
| A DuckDB table             | `toTable({ table })`, without `format` |

| `format.type` | Options |
| --- | --- |
| `"csv"` | `header`, `delimiter`, `quote`, `escape`, `nullString`, `dateFormat`, `timestampFormat`, `compression` |
| `"parquet"` | `compression`, `rowGroupSize`, `preserveOrder` |
| `"excel"` | `header`, `sheet`, `sheetRowLimit` |

## Send a download

`toResponse()` returns a web `Response`, with its headers. Return it as is in Next.js, Hono, Bun or Deno. Give the signal of the request: the export stops when the user leaves.

```typescript
import { sql } from "@flowblade/source-duckdb";
import type { QueryExporter } from "@flowblade/sqlduck/export";

declare const exporter: QueryExporter;

export const GET = async (request: Request): Promise<Response> =>
  await exporter.toResponse({
    sql: sql`SELECT id, name FROM user ORDER BY id`,
    format: { type: "csv", header: true },
    filename: "users.csv",
    signal: request.signal,
  });
```

With Express or `node:http`, pipe it:

```typescript
import type { ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";

export const send = async (response: Response, res: ServerResponse) => {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  await pipeline(response.body!, res);
};
```

## Export a query of another database

The exporter only runs on DuckDB. For Postgres, SQL Server or MySQL, give a Kysely query as `source` instead of `sql`: its rows are streamed into a temporary table, exported, then the table is dropped.

It needs Kysely 0.29 or newer, Zod, and the driver of the database: `pnpm add "kysely@^0.29.0" zod`.

```typescript
import { KyselyQueryWithZodSchema } from "@flowblade/sqlduck/kysely";
import type { Kysely } from "kysely";
import * as z from "zod";

type DB = { user: { id: number; name: string } };

// `exporter` is the one of the setup
export const exportUsers = async (db: Kysely<DB>) =>
  await exporter.toFile({
    source: new KyselyQueryWithZodSchema({
      query: db.selectFrom("user").select(["id", "name"]),
      // the columns of the temporary table, the same as the query
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    }),
    format: { type: "excel", header: true, sheet: "Users" },
    file: "/data/exports/users.xlsx",
  });
```

The types of the schema are the ones of the `load-tables` skill. A statement of a `CrossQuery` is also a `source`: see the `cross-query` skill.

## Rename, filter or sort

```typescript
import { sql } from "@flowblade/source-duckdb";
import type { QueryExporter } from "@flowblade/sqlduck/export";

export const exportNames = async (exporter: QueryExporter) =>
  await exporter.toFile({
    sql: sql`SELECT id, name, password FROM user`,
    format: { type: "csv", header: true },
    file: "/data/exports/users.csv",
    mapQuery: (query) => sql`SELECT * FROM (${query}) ORDER BY id`,
    // column of the query -> name in the file. The others are dropped
    selectColumns: { id: "User ID", name: "Name" },
  });
```

## Object storage and tables

DuckDB finds the credentials in a secret whose `scope` matches the url. Create it once, on the same connection:

```typescript
import { sql } from "@flowblade/source-duckdb";
import { DuckSecretsManager, Table } from "@flowblade/sqlduck";
import type { QueryExporter } from "@flowblade/sqlduck/export";

declare const exporter: QueryExporter;

await new DuckSecretsManager(conn).create({
  name: "exports_azure",
  type: "azure",
  connectionString: process.env.AZURE_STORAGE_CONNECTION_STRING!,
  scope: "az://exports/",
});

await exporter.toObjectStorage({
  sql: sql`SELECT id, name FROM user`,
  format: { type: "parquet" },
  url: "az://exports/2026/users.parquet",
});

await exporter.toTable({
  sql: sql`SELECT user_id, sum(amount) AS total FROM sales GROUP BY user_id`,
  table: new Table({ name: "totals" }),
  mode: "createOrReplace", // "create" by default: fails when the table exists
});
```

## Common mistakes

### CRITICAL: building the SQL with strings

`sql: "SELECT ..."` doesn't compile, and joining strings opens the door to SQL injection. Use the `sql` tag of `@flowblade/source-duckdb`.

### HIGH: a query of Postgres given as `sql`

`sql` runs on DuckDB, where the tables of Postgres don't exist. Use `source`.

### HIGH: `format` as a string

```typescript expect-error
import { sql } from "@flowblade/source-duckdb";
import type { QueryExporter } from "@flowblade/sqlduck/export";

declare const exporter: QueryExporter;

await exporter.toFile({
  sql: sql`SELECT 1 AS id`,
  format: "csv", // Wrong: use { type: "csv" }
  file: "/data/exports/one.csv",
});
```

### MEDIUM: the first Excel or storage export needs the network

DuckDB installs its `excel`, `azure` or `httpfs` extension at the first export. In a container without network access, install it when you build the image.

### MEDIUM: a response that nobody reads

Its temporary file is deleted when the body is read, cancelled or aborted, and after 60 seconds without a read (`idleTimeoutMs`). Always return or pipe the response.

## Check the result

- `rowCount` is the number of exported rows, for every method except `toResponse()`.
- For `toResponse()`, the status `200` only means that the query succeeded and the file is ready. The download can still fail after it, ie: the client leaves, or a timeout. In a test, read the body to the end (`await response.text()`) and check its content.

## When you upgrade the package

The package is in `0.x`: **a minor version can have breaking changes**. Two files in `node_modules/@flowblade/sqlduck/` tell what changed:

- `UPGRADE.md`: the breaking changes by version, and how to migrate. A version without any isn't in it.
- `CHANGELOG.md`: all the changes of every release, the newest first. It's long: only read the versions you need.

Before you change the version, note the installed one. After the install, read **every** version between the old and the new one in `UPGRADE.md`, do its **Migrate** steps, then the same versions in `CHANGELOG.md`. Some changes compile but behave differently, ie: a new default timeout: don't rely on the type check only. This skill describes the installed version: trust it over what you remember.

`@flowblade/source-duckdb`, `@flowblade/source-kysely` and `@flowblade/sql-tag` have the same two files.

Reference: [export](https://flowblade.pages.dev/docs/sqlduck/export), [secrets](https://flowblade.pages.dev/docs/sqlduck/managers#secrets-manager).

# @flowblade/source-databricks-sql

[Databricks SQL](https://docs.databricks.com/en/dev-tools/nodejs-sql-driver.html) datasource for Flowblade, built on [`@databricks/sql`](https://github.com/databricks/databricks-sql-nodejs): run parameterized statements on a SQL warehouse (or a cluster) and get a `QResult` (rows, error and metadata) instead of exceptions, stream rows, and cancel running statements. Same contracts as [`@flowblade/source-kysely`](https://github.com/belgattitude/flowblade/tree/main/packages/source-kysely#readme) and `@flowblade/source-duckdb`.

> **Status**: new package (0.x). Covered by unit tests on a fake session, and e2e tests (`pnpm test-e2e`, including abort and value conversions) verified against a Databricks Free Edition warehouse. They need a Databricks SQL warehouse and are skipped without `DATABRICKS_HOST`, `DATABRICKS_HTTP_PATH` and `DATABRICKS_TOKEN`. Transactions aren't supported (the driver has none).

## Install

```bash
pnpm add @flowblade/source-databricks-sql @databricks/sql
```

> 🤖 Using a coding agent? This package ships a skill, see [Use with coding agents](https://flowblade.pages.dev/docs/coding-agents).

Node.js 22.23 or newer (the driver itself requires a recent Node 22/24/26 patch release, see its `engines`).

## Quick start

```typescript
import { DBSQLClient } from "@databricks/sql";
import { DatabricksDatasource, sql } from "@flowblade/source-databricks-sql";

const client = new DBSQLClient();
await client.connect({
  host: process.env.DATABRICKS_HOST!,
  path: process.env.DATABRICKS_HTTP_PATH!,
  token: process.env.DATABRICKS_TOKEN!,
});
// The session (and the client) lifecycle is yours
const session = await client.openSession({
  initialCatalog: "main",
  initialSchema: "shop",
});

const ds = new DatabricksDatasource({ connection: session });

const { data, error, meta } = await ds.query(
  sql<{ id: number; name: string }>`
    SELECT id, name FROM product WHERE brand = ${brand}
  `,
  { name: "getProducts" }
);

if (error) {
  // error: QError (message, code "QUERY_FAILED" | "ABORTED", cause)
  console.error(error.message, error.cause);
} else {
  console.log(`${data.length} rows in ${meta.getTotalTimeMs()}ms`);
}

// when done
await session.close();
await client.close();
```

Values interpolated in the `sql` tag are sent as positional parameters (`?`), never concatenated in the statement.

| Method | Description |
| --- | --- |
| `query()` | Returns a `QResult` (`data`, `error`, `meta`), never throws |
| `queryOrThrow()` | Returns `{ data, meta }`, throws `QErrors.QueryFailed` or `QErrors.Aborted` |
| `queryOne()` | One row or `null`, `TOO_MANY_RESULTS` error with several rows |
| `queryOneOrThrow()` | One row, throws `NoResult` / `TooManyResults` (or returns `defaultValue`) |
| `stream()` | Async iterator over the rows, fetched by chunks (`chunkSize`) |
| `getConnection()` | The underlying `@databricks/sql` session |

## Options

- `signal`: an `AbortSignal` cancelling the statement on Databricks, the result is `ABORTED` with the reason as `cause`.
- `timeout` (milliseconds): cancels the statement like a `signal`, both can be combined. Set defaults with `defaultOptions.query` and `defaultOptions.stream`.
- `queryTimeout` (seconds, clusters only) and `queryTags`: forwarded to the statement. Set defaults with `defaultOptions.query`.
- `logParams: false` keeps the values out of the logs. Logs go through [logtape](https://logtape.org) (category `["flowblade", "databricks"]`).

## Good to know

- Rows are the driver's objects, keyed by column name: columns sharing a name overwrite each other, alias them. Values follow the driver conversions: `DATE` and `TIMESTAMP` as `Date` objects, `DECIMAL` and `BIGINT` as `number` (a `BIGINT` above 2^53 loses precision, cast it to `STRING`), complex types parsed from JSON.
- Aborting a statement is best effort: `cancel()` is sent to Databricks, and the result is never returned as complete once the signal is aborted.
- `meta.columnModel` isn't available yet.

## License

MIT

# @flowblade/source-duckdb

[![npm](https://img.shields.io/npm/v/@flowblade/source-duckdb?style=for-the-badge&label=Npm&labelColor=444&color=informational)](https://www.npmjs.com/package/@flowblade/source-duckdb) [![changelog](https://img.shields.io/static/v1?label=&message=changelog&logo=github&style=for-the-badge&labelColor=444&color=informational)](https://github.com/belgattitude/flowblade/blob/main/packages/source-duckdb/CHANGELOG.md) [![bundles](https://img.shields.io/static/v1?label=&message=esm&logo=rolldown&style=for-the-badge&labelColor=444&color=informational)](https://github.com/belgattitude/flowblade/blob/main/packages/source-duckdb/.size-limit.ts) [![node](https://img.shields.io/static/v1?label=Node&message=22.23%2b&logo=node.js&style=for-the-badge&labelColor=444&color=informational)](#compatibility) [![downloads](https://img.shields.io/npm/dm/@flowblade/source-duckdb?style=for-the-badge&labelColor=444)](https://www.npmjs.com/package/@flowblade/source-duckdb) [![license](https://img.shields.io/npm/l/@flowblade/source-duckdb?style=for-the-badge&labelColor=444)](https://github.com/belgattitude/flowblade/blob/main/LICENSE)

Duckdb datasource adapter based on [@duckdb/node-api](https://github.com/duckdb/duckdb-node-neo)

## Install

```bash
pnpm add @flowblade/source-duckdb @duckdb/node-api
```

### Query the database

```typescript
import { DuckdbDatasource, sql } from "@flowblade/source-duckdb";

// See setup below
import { ds } from "./config.ts";

const params = {
  min: 10,
  max: 99,
  name: "test",
  createdAt: new Date().toISOString(),
};

type Row = { productId: number; name: "test"; createdAt: string };

const rawSql = sql<Row>`

      WITH products(productId, createdAt)
          AS MATERIALIZED (
               FROM RANGE(1,100) SELECT 
               range::INT,
               TIMESTAMPTZ '2025-01-01 12:30:00.123456789+01:00'
          )
      
      SELECT productId, 
             ${params.name} as name,
             createdAt
             
      FROM products 
      WHERE productId BETWEEN ${params.min}::INTEGER AND ${params.max}::INTEGER
      AND createdAt < ${params.createdAt}::TIMESTAMPTZ
    `;

const result = await ds.query(rawSql);

const { data, meta, error } = result;

if (error) {
  // Typed as QError, data is undefined
  console.log(error.code, error.message);
} else {
  // Checking error narrows data to Row[]
  console.log(data);
}

// Optionally: map over the data to transform it
const { data: mappedData } = result.map((row) => {
  return {
    id: row.productId,
    key: `key-${row.productId}`,
  };
});

// Or get the rows, throws a QErrors.QueryFailed on error (the DuckDB error as cause)
const { data: rows } = await ds.queryOrThrow(rawSql);
```

### Query a single row

`queryOne()` expects at most one row. Like `query()` it never throws: `data` holds the row, or `null` when the query returns no row.

```typescript
const query = sql<{ id: number; name: string }>`
  SELECT id, name FROM product WHERE id = ${id}::INTEGER
`;

const { data: product, error } = await ds.queryOne(query);

if (error) {
  // Query failure, or more than one row (error.code === "TOO_MANY_RESULTS")
  throw new Error(error.message, { cause: error.cause });
}
if (product === null) {
  // Not found, ie: return a 404
}

// Optionally: map the row (null is kept as is, the mapper isn't called)
const { data: item } = (await ds.queryOne(query)).map((row) => ({
  ...row,
  key: `key-${row.id}`,
}));
```

`queryOneOrThrow()` returns the row, and throws when there isn't exactly one:

```typescript
import { QErrors } from "@flowblade/source-duckdb";
import { HttpNotFound } from "@httpx/exception";

// Throws a QErrors.NoResult (no row) or a QErrors.TooManyResults (more than one)
const { data: row, meta } = await ds.queryOneOrThrow(query);

// Return a default value when there's no row (still throws on query
// failure and when there's more than one row)
const { data: settings } = await ds.queryOneOrThrow(settingsQuery, {
  defaultValue: defaultSettings,
});

// Throw your own errors
const { data: product } = await ds.queryOneOrThrow(query, {
  onNoResult: ({ error }) =>
    new HttpNotFound({ message: `${id} not found`, cause: error }),
});

// Or recognize the flowblade errors
try {
  await ds.queryOneOrThrow(query);
} catch (e) {
  if (e instanceof QErrors.NoResult) {
    // e.statusCode === 404
  } else if (e instanceof QErrors.TooManyResults) {
    console.error(`Expected one row, got ${e.rowCount}`); // e.statusCode === 500
  }
  throw e;
}
```

The error factories and the `timeout` can also be set once for the whole datasource with `defaultOptions`, keyed by method name (the options passed per query win):

```typescript
import { HttpInternalServerError, HttpNotFound } from "@httpx/exception";

const ds = new DuckdbDatasource({
  connection: duckdb,
  defaultOptions: {
    // Abort the queries after 30 seconds, `{ timeout }` per query wins
    query: { timeout: 30_000 },
    // Used by queryOneOrThrow() only, queryOne() never throws
    queryOneOrThrow: {
      // onError: ({ error }) => ..., for query failures
      onNoResult: ({ error }) =>
        new HttpNotFound({ message: "Resource not found", cause: error }),
      onTooManyResults: ({ error, rowCount }) =>
        new HttpInternalServerError({
          message: `Expected one row, got ${rowCount}`,
          cause: error,
        }),
    },
  },
});
```

`QErrors.NoResult` and `QErrors.TooManyResults` carry a suggested http `statusCode` (404 and 500), see [Error handling](#error-handling).

#### Migrating from `queryOne().getOrThrow()`

`QResult.getOrThrow()` is deprecated, use `queryOneOrThrow()`. By default it throws the same errors, but it also applies the `defaultOptions.queryOneOrThrow` factories, which `getOrThrow()` ignored: when they're set, pass `onError: ({ error }) => error` (and `onTooManyResults`) to keep the default errors. Set `defaultValue: null` to keep getting `null` when there's no row:

```typescript
// ⚠️ Deprecated
const row = (await ds.queryOne(query)).getOrThrow();

// ✅ Same behavior: null when there's no row
const { data: row } = await ds.queryOneOrThrow(query, { defaultValue: null });
```

Prefer `defaultValue` (or checking `error`) to falling back on `data`, which hides failures:

```typescript
// ✅ Query failures and more than one row still throw
const { data: settings } = await ds.queryOneOrThrow(query, {
  defaultValue: defaultSettings,
});

// ❌ On error, data is undefined: the fallback hides the failure
const { data } = await ds.queryOne(query);
const settings = data ?? defaultSettings;
```

> **Note**: the SQL is never rewritten (no `LIMIT` added) and checking the row count costs nothing, but all rows are fetched. When the query isn't constrained by a unique key, bound it to 2 rows (ie: `LIMIT 2`).

### Streaming

Rows are streamed chunk by chunk from DuckDB, converted like `query()` results:

```typescript
const stream = ds.stream(rawSql, {
  name: "getProducts",
  // Optional abort signal, see "Aborting queries"
  signal: AbortSignal.timeout(30_000),
});

for await (const row of stream) {
  console.log(row.productId);
  if (row.productId === 50) {
    // Breaking or returning before the stream has ended is supported
    break;
  }
}
```

A failed stream throws a `QErrors.QueryFailed` with the DuckDB error as `cause`, or a `QErrors.Aborted` (see [Aborting queries](#aborting-queries)). The `chunkSize` option is ignored, DuckDB uses its own chunk size (2048 rows).

### Error handling

`query()` never throws, failures are returned in `result.error` with the original DuckDB error as `cause` (or the abort reason when aborted):

```typescript
const result = await ds.query(rawSql);

if (result.error) {
  console.log(result.error.message); // ie: "Failed to extract statements: Parser Error: ..."
  console.log(result.error.cause); // The original DuckDB error
}

// The cause is never serialized, safe to send to clients
const json = result.toJsonifiable();
```

Every error has a `code`, to `switch` over:

```typescript
const { data, error } = await ds.query(query);
if (error) {
  switch (error.code) {
    case "QUERY_FAILED": // the DuckDB error is the cause
    case "QUERY_CONFLICT": // concurrent write to the same rows, can be run again
    case "ABORTED": // aborted with the signal, the abort reason is the cause
    case "TOO_MANY_RESULTS": // queryOne() got more than one row
    case "MAP_FAILED": // the result.map() transform threw
  }
}
```

The throwing methods (`queryOrThrow()`, `queryOneOrThrow()` and `stream()`) throw errors exported under the `QErrors` namespace, usable with `instanceof`:

| Error | When | `statusCode` |
| --- | --- | --- |
| `QErrors.QueryFailed` | the query failed, message prefixed with `"Query failed: "`, the DuckDB error as `cause` | 500 |
| `QErrors.Aborted` | the query was aborted, message prefixed with `"Query aborted: "`, the abort reason as `cause` | 504 on timeout, 499 otherwise |
| `QErrors.NoResult` | `queryOneOrThrow()` got no row | 404 |
| `QErrors.TooManyResults` | `queryOne()` / `queryOneOrThrow()` got more than one row (with `rowCount`) | 500 |

The `statusCode` is a suggested http status, recognized by http error helpers such as `isErrorWithErrorStatusCode()` from `@httpx/exception`:

```typescript
import { QErrors } from "@flowblade/source-duckdb";
import { isErrorWithErrorStatusCode } from "@httpx/exception";

try {
  const { data } = await ds.queryOrThrow(query, {
    signal: AbortSignal.timeout(5_000),
  });
} catch (e) {
  if (e instanceof QErrors.Aborted) {
    // e.statusCode === 504, e.cause is the TimeoutError
  }
  if (isErrorWithErrorStatusCode(e)) {
    // ie: return new Response(null, { status: e.statusCode });
  }
  throw e;
}
```

To throw your own errors, the throwing methods accept error factories, per call or as datasource defaults (`defaultOptions`, keyed by method name, the options passed per call win). Each factory receives the default error, useful as `cause`:

| Method | Factories | Datasource defaults |
| --- | --- | --- |
| `queryOrThrow()` | `onError` | `defaultOptions.queryOrThrow` |
| `queryOneOrThrow()` | `onError`, `onNoResult`, `onTooManyResults` | `defaultOptions.queryOneOrThrow` |

`onError({ error, qError, meta })` handles query failures (`qError.code`: `"QUERY_FAILED"` or `"ABORTED"`), the row count errors have their own factories.

```typescript
import { HttpGatewayTimeout, HttpInternalServerError } from "@httpx/exception";

const onError = ({ error, qError }) =>
  qError.code === "ABORTED"
    ? new HttpGatewayTimeout({ cause: error })
    : new HttpInternalServerError({ cause: error });

// Per call
const { data } = await ds.queryOrThrow(query, { onError });

// Or for the whole datasource
const ds = new DuckdbDatasource({
  connection: duckdb,
  defaultOptions: {
    queryOrThrow: { onError },
    queryOneOrThrow: { onError },
  },
});
```

### Transactions

Run queries in a transaction with `transaction()` (returns a QResult, never throws) or `transactionOrThrow()`. The callback receives a datasource (`tx`) running its queries in the transaction: committed when the callback returns, rolled back when it throws or calls `tx.rollback()`. Throw `QErrors.DomainRollback` for an expected business rejection.

```typescript
const {
  data: count,
  error,
  meta,
} = await ds.transaction(
  async (tx) => {
    await tx.queryOrThrow(sql`DELETE FROM product WHERE expired`);
    await tx.queryOrThrow(sql`INSERT INTO product SELECT * FROM staging`);
    const { data: row } = await tx.queryOneOrThrow(
      sql<{ count: number }>`SELECT count(*)::INTEGER as count FROM product`
    );
    if (row.count === 0) {
      tx.rollback("empty product table"); // error.code: "ROLLED_BACK"
    }
    return row.count;
  },
  { name: "refreshProducts" } // also: accessMode ("read only"), signal, retry
);
if (error) {
  // "ROLLED_BACK": callback threw unexpectedly (ie: tx.queryOrThrow()) or called tx.rollback()
  // "DOMAIN_ROLLBACK": callback threw QErrors.DomainRollback; reason/details are preserved
  // "TRANSACTION_FAILED": a query failed (handled by the callback), or couldn't begin, commit or roll back
  // "TRANSACTION_CONFLICT": conflicts with a concurrent transaction, see retry
  // "ABORTED": aborted with signal, never committed
  console.error(error.code, error.message, error.cause);
}
```

Throw `QErrors.DomainRollback` from the transaction callback for an expected domain rejection that should roll back. `transaction()` reports `DOMAIN_ROLLBACK` with serializable `reason` and `details`; `transactionOrThrow()` rethrows the error instance for `instanceof` handling. See the [core transaction guide](https://belgattitude.github.io/flowblade/docs/core#domain-rollbacks) for an example.

After a failed statement, DuckDB leaves the transaction available for an explicit rollback. Flowblade can therefore roll it back normally and preserve the callback or domain rollback error; no special handling like SQL Server error `3903` is needed.

Conflicts with a concurrent transaction (serialization failure, deadlock) are reported as `TRANSACTION_CONFLICT`, run the transaction again with the `retry` option (the callback is called again: keep its side effects in the transaction):

```typescript
const { data, error } = await ds.transaction(fn, {
  // waits 25-50ms, 50-100ms then 100-200ms by default (exponential backoff
  // with jitter), or set delayMs: (retry) => ms
  retry: { maxRetries: 3 },
});
```

The retry policy can be set for all the transactions of the datasource with `defaultOptions.transaction.retry`, the `retry` fields passed per transaction win (ie: `{ maxRetries: 0 }` disables the retries). `createExponentialBackoff()` configures the delay (`initialDelayMs`, `maxDelayMs` and `jitter`: `"equal"` by default, `"full"` or `"none"`):

```typescript
import { createExponentialBackoff } from "@flowblade/core";

const ds = new DuckdbDatasource({
  connection: conn,
  defaultOptions: {
    transaction: {
      retry: {
        maxRetries: 3,
        // 0-100ms, 0-200ms then 0-400ms
        delayMs: createExponentialBackoff({
          initialDelayMs: 100,
          maxDelayMs: 2000,
          jitter: "full",
        }),
      },
    },
  },
});
```

DuckDB conflicts happen between connections of the same database (ie: `Conflict on update!`).

The transaction holds the connection: queries and streams of the datasources sharing the connection wait for it to end, and it waits for the running ones before beginning. In the callback, they run in the transaction (prefer `tx` though).

Code using the connection directly (`getConnection()`) can take part with `withConnectionLock()`: a transaction doesn't begin while the callback runs, and in a transaction callback it runs in the transaction (an error then prevents the commit).

```typescript
import { withConnectionLock } from "@flowblade/source-duckdb";

const conn = ds.getConnection();
await withConnectionLock(conn, async () => {
  await conn.run("CREATE TABLE product AS SELECT * FROM staging");
  await conn.run("DROP TABLE staging");
});
```

`isInConnectionTransaction(conn)` tells whether the current code runs in a transaction callback on the connection, ie: to skip a `CHECKPOINT` (DuckDB can't checkpoint in a transaction).

> **Note**: DuckDB aborts the transaction on any failed query (and would silently roll back on commit): after a failed `tx.query()` (it never throws), the transaction is rolled back with a `TRANSACTION_FAILED` error. Prefer the throwing methods in the callback. DuckDB has no isolation levels (snapshot isolation) nor nested transactions.

### Several connections: `DuckdbConnectionManager`

DuckDB runs one query at a time per connection. Queries sent concurrently on a single connection are accepted, but wait for each other, and aborting one interrupts the others. Give the datasource a `DuckdbConnectionManager` to run them on several connections of the same instance:

```typescript
import { DuckDBInstance } from "@duckdb/node-api";
import {
  DuckdbConnectionManager,
  DuckdbDatasource,
} from "@flowblade/source-duckdb";

// The database: a file, or ":memory:". Create it once per process
const instance = await DuckDBInstance.create("/data/app.duckdb");

// Opens the connections itself, no need for instance.connect()
const manager = new DuckdbConnectionManager({ instance, maxConnections: 2 });

// Datasources can share the manager, each with its default priority:
// "low", "normal" (default) or "high"
const dashboards = new DuckdbDatasource({
  connection: manager,
  priority: "high",
});
const reports = new DuckdbDatasource({ connection: manager, priority: "low" });

await reports.query(slowQuery);
await reports.query(urgentQuery, { priority: "high" }); // the query wins

// Before closing the instance: the running queries have 5 seconds to end by
// default, the remaining ones are then aborted
await manager.close();
instance.closeSync();
```

The `instance` is the DuckDB database itself, and the connections are sessions on it. If you already have a connection, reuse its instance to work on the same database:

```typescript
const manager = new DuckdbConnectionManager({
  instance: connection.instance,
});
```

Each query, stream and transaction holds a connection until it ends. When they are all in use, the calls wait in a queue.

| Option | Default | Description |
| --- | --- | --- |
| `instance` |  | The DuckDB instance, ie: `connection.instance` |
| `maxConnections` | `4` | Connections used at the same time, `1` for a plain queue |
| `scheduling` | `"priority"` | The highest `priority` first, then the first to ask. `"fifo"` ignores the priorities |
| `acquireTimeoutMs` | `30_000` | Maximum wait for a connection, the query then fails with a `DuckdbAcquireTimeoutError` as `cause`. `Infinity` disables it |
| `closeGracePeriodMs` | `5_000` | Time given by `close()` to the running queries before aborting them, `0` for none. Keep it shorter than the shutdown delay of your platform, ie: 10 seconds for `docker stop` |
| `onConnect` |  | Set up each connection (`USE`, `SET SESSION`...), it runs for every call |

`signal` and `timeout` include the wait. `manager.getStats()` returns the number of connections in use and of waiting calls.

- **An open connection costs almost nothing, running queries do.** `threads` and `max_memory` are limits of the instance, not of a connection: two connections don't double them. Two heavy queries running together share the threads, and each needs its own working memory. When they reach `max_memory` together, DuckDB spills to disk when it can, or fails with an out of memory error: lower `maxConnections` in that case.
- **A low priority can wait** for as long as higher ones keep coming, up to `acquireTimeoutMs`.
- **Write conflicts become possible** when two connections write the same rows: DuckDB fails the second one with the code `QUERY_CONFLICT` (`QErrors.QueryConflict`). Set `retry` to run it again, see below. In a transaction it's `TRANSACTION_CONFLICT`, set the `retry` option of the transaction.
- **`close()` never blocks forever**: after `closeGracePeriodMs` (or `manager.close({ gracePeriodMs })`), the running queries, streams and transactions are aborted as with a `signal`. Their error is `ABORTED` with a `DuckdbManagerClosedError` as `cause`. A connection still held 250ms later is closed, ie: a stream that isn't read. Code that isn't running a query can't be stopped: a transaction or `withConnection()` callback goes on, but its next query fails and nothing is committed.
- **Don't query the manager while iterating over a stream with `maxConnections: 1`**: the stream holds the only connection.

Retry the write conflicts, per query or for the datasource. It's off by default:

```typescript
const ds = new DuckdbDatasource({
  connection: manager,
  defaultOptions: { query: { retry: { maxRetries: 3 } } },
});

await ds.query(updateStock, { retry: { maxRetries: 5 } }); // the query wins
```

The delay is an exponential backoff with jitter (25-50ms, 50-100ms, 100-200ms... up to 1s), set `delayMs` to change it. The connection is released meanwhile, and `signal` and `timeout` cover all the attempts. Only conflicts are retried, not duplicate keys. Use it with a single statement: the previous ones of a multi-statement query would run again.

`TEMP` tables, `USE` and variables only exist on their connection. Use `withConnection()` when several queries need the same one, or for a library that calls `getConnection()`, such as sqlduck:

```typescript
const rows = await ds.withConnection(async (conn) => {
  await conn.queryOrThrow(sql`CREATE TEMP TABLE top AS SELECT 1 AS id`);
  const { data } = await conn.queryOrThrow(sql`SELECT * FROM top`);
  return data;
});

await ds.withConnection(async (conn) => {
  const cross = new CrossQuery({ duckdb: conn });
  return await cross.queryOrThrow(statement);
});
```

### Aborting queries

All the query methods and `stream()` accept an [AbortSignal](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal), the running query is interrupted with [`connection.interrupt()`](https://github.com/duckdb/duckdb-node-neo):

```typescript
const result = await ds.query(rawSql, {
  signal: AbortSignal.timeout(5_000),
});
// An aborted query returns an error result with code "ABORTED", the throwing
// methods and streams throw a QErrors.Aborted (504 on timeout, 499 otherwise).
// In both cases the error cause is the abort reason (ie: AbortError, TimeoutError)
```

> **Note**: the interrupt applies to the connection, so it stops whatever runs on the datasource connection at that time.

### Logging

Queries are logged with [LogTape](https://logtape.org) under the `["flowblade", "duckdb"]` category: debug when starting, info on success (time and affected rows), error on failure. `queryOne()` and `queryOneOrThrow()` also log more than one row as a warning and no row at debug level. Nothing is logged until LogTape is configured by your application:

```typescript
import { flowbladeLogtapeDuckdbConfig } from "@flowblade/source-duckdb";
import { configure, getConsoleSink } from "@logtape/logtape";

await configure({
  sinks: { console: getConsoleSink() },
  loggers: [
    {
      category: flowbladeLogtapeDuckdbConfig.categories,
      lowestLevel: "info",
      sinks: ["console"],
    },
  ],
});
```

Logs include the sql and its params. When params might contain sensitive data, leave them out of the logs (they stay available in the result meta):

```typescript
const ds = new DuckdbDatasource({ connection: duckdb, logParams: false });
```

A custom LogTape logger can also be given with the `logger` option.

### Create a duckdb instance

```typescript
import os from "node:os";

import { type DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { DuckdbDatasource } from "@flowblade/source-duckdb";

// Create a connection to a DuckDB instance
const createInstance = async (maxThreads = 4): Promise<DuckDBInstance> => {
  const availableThreads = os.availableParallelism();
  const maxParallelism = Math.min(maxThreads, availableThreads - 1);
  const threads = availableThreads > 1 ? maxParallelism : undefined;

  return await DuckDBInstance.create(":memory:", {
    // Choose between READ_ONLY or READ_WRITE
    // Note that in READ_WRITE mode concurrency is limited to 1
    // See: https://duckdb.org/docs/connect/concurrency.html
    access_mode: "READ_WRITE",
    max_memory: "64MB",
    // Using more threads may require additional memory
    ...(threads ? { threads: threads.toString(10) } : {}),
  });
};

const instance = await createInstance();
const duckdb = await instance.connect();

// Create a duckdb datasource
export const ds = new DuckdbDatasource({ connection: duckdb });
```

The datasource does not own or close the connection or instance. Once the application has stopped using the datasource, close both resources (connection first):

```typescript
duckdb.closeSync();
instance.closeSync();
```

## Compatibility

| Level | CI | Description |
| --- | --- | --- |
| Node | ✅ | Requires 22.23+, CI for 22.x, 24.x & 26.x |
| Bun | ✅ | Bun 1.4+, unit tests run on CI with the latest Bun |
| Deno | ✅ | Deno LTS, unit tests run on CI with Deno 2 |
| DuckDB | ✅ | `@duckdb/node-api` 2.x (`^2.0.1-r.2`), 1.x is no longer supported |
| Typescript | ✅ | TS 5.0 + / [are-the-type-wrong](https://github.com/arethetypeswrong/arethetypeswrong.github.io) checks on CI. |
| ES2022 | ✅ | Dist files checked with [es-check](https://github.com/yowainwright/es-check) |

## Contributors

Contributions are welcome. Have a look to the [CONTRIBUTING](https://github.com/belgattitude/flowblade/blob/main/CONTRIBUTING.md) document.

## Sponsors

[Sponsor](<[sponsorship](https://github.com/sponsors/belgattitude)>), [coffee](<(https://ko-fi.com/belgattitude)>), or star – All is spent for quality time with loved ones. Thanks ! 🙏❤️

### Special thanks to

<table>
  <tr>
    <td>
      <a href="https://www.jetbrains.com/?ref=belgattitude" target="_blank">
         <img width="65" src="https://asset.brandfetch.io/idarKiKkI-/id53SttZhi.jpeg" alt="Jetbrains logo" />
      </a>
    </td>
  </tr>
  <tr>
    <td align="center">
      <a href="https://www.jetbrains.com/?ref=belgattitude" target="_blank">JetBrains</a>
    </td>
   </tr>
</table>

## License

MIT © [Sébastien Vanvelthem](https://github.com/belgattitude) and contributors.

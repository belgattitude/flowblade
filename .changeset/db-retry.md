---
"@flowblade/core": minor
"@flowblade/source-duckdb": minor
"@flowblade/source-knex": minor
"@flowblade/source-kysely": minor
---

feat: common `retry` option for the queries and the transactions, with an exponential backoff and jitter

- `query()`, `queryOrThrow()`, `queryOne()` and `queryOneOrThrow()` of `KyselyDatasource` and `KnexDatasource` have a `retry` option, like `DuckdbDatasource`. Set it per query, or for all of them with `defaultOptions.query.retry`.
- `retry: true` enables the retries with the default options, `retry: false` disables them for a call. The constructors throw a `RangeError` when a default `retry` option is invalid.
- `retry` has new fields for the queries and the transactions: `maxAttempts` (4 by default), `baseDelayMs` (250ms), `maxDelayMs` (5 seconds) and `shouldRetry` (the conflicts by default). `maxRetries`, `delayMs` and `createExponentialBackoff()` still work, but are deprecated.
- The default delay is now 0-250ms, 0-500ms then 0-1s (full jitter), see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#new-retry-options).
- `withDbRetry()`, exported by `@flowblade/core`, retries any function that throws or returns a `QResult`, and gives it the `signal`. `isTransientDbError()` tells whether an error is a conflict that can be retried.
- The metadata of a query has the number of `retries`.
- `assertNumericDelay()`, exported by `@flowblade/core/datasource`, checks an option holding a number of milliseconds. `DuckdbConnectionManager` and `DuckdbDatasource` now refuse a delay given as a string.

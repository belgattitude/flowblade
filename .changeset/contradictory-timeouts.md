---
"@flowblade/core": minor
"@flowblade/source-duckdb": minor
"@flowblade/sqlduck": minor
---

Timeouts that contradict each other throw a `RangeError`, instead of being silently ignored

- `retry`: a `baseDelayMs` longer than the `maxDelayMs` set with it, or than its default
- `cross.stream()`: an `idleTimeoutMs` longer than the one of the DuckDB connection, which would close the stream first
- `toResponse()`: an `idleTimeoutMs` longer than the `maxStreamTimeMs` set with it

New `getIdleTimeoutMs()` method of `DuckdbDatasource`, and `idleTimeoutMs` property of `DuckdbConnectionManager`.

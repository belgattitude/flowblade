---
"@flowblade/source-duckdb": minor
"@flowblade/sqlduck": minor
---

`CrossQuery` calls don't wait for each other's sources any more (#1658)

With a `DuckdbConnectionManager`, a call now takes one of the `maxConnections` once its sources are loaded, for its DuckDB query. 16 calls with 200 ms sources and `maxConnections: 2` take 226 ms instead of 1,658 ms.

- New `maxLoadingConnections` option of the manager, `16` by default or `maxConnections` when it's higher: the number of calls loading their sources at the same time. It limits the queries sent to the other databases, and the memory of the loaded tables.
- `manager.getStats()` also returns `loading` and `maxLoadingConnections`.
- The meta has two `cross-query:acquire` spans: before the loads, then before the DuckDB query.

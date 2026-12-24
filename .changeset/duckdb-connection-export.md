---
"@flowblade/source-duckdb": minor
---

Breaking: `DuckdbConnectionManager`, and the functions working on a DuckDB connection, have their own import path, `@flowblade/source-duckdb/connection`

```diff
- import { DuckdbConnectionManager, DuckdbDatasource } from "@flowblade/source-duckdb";
+ import { DuckdbDatasource } from "@flowblade/source-duckdb";
+ import { DuckdbConnectionManager } from "@flowblade/source-duckdb/connection";
```

These exports move:

- `DuckdbConnectionManager`, `DuckdbConnectionManagerParams`, `DuckdbManagerClosedError` and `DuckdbQueueFullError`
- `withConnectionLock`, `runOnConnection`, `isInConnectionTransaction`, `getConnectionLifecycle` and `DuckdbConnectionLifecycle`

Without the manager, `@flowblade/source-duckdb` is 16 kB smaller: 85 kB instead of 101 kB (uncompressed).

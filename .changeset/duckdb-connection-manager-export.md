---
"@flowblade/source-duckdb": minor
---

Breaking: `DuckdbConnectionManager` has its own import path, `@flowblade/source-duckdb/connection-manager`

```diff
- import { DuckdbConnectionManager, DuckdbDatasource } from "@flowblade/source-duckdb";
+ import { DuckdbDatasource } from "@flowblade/source-duckdb";
+ import { DuckdbConnectionManager } from "@flowblade/source-duckdb/connection-manager";
```

`DuckdbConnectionManagerParams`, `DuckdbManagerClosedError` and `DuckdbQueueFullError` move with it. Without the manager, the package is 15 kB smaller: 86 kB instead of 101 kB (uncompressed).

---
"@flowblade/sqlduck": patch
---

Internal cleanup, no API change: the appender strategies (`ChunkAppenderStrategy`, `NativeChunkAppenderStrategy`, `RowAppenderStrategy`) share their option validation and appender session, `DuckTableLoader` progress reporting and `CrossQuery` materialization are split into smaller units, duplicated helpers of the materialization cache are merged, and the unused `rowsToColumns` helper is removed. Computing the key of a cached `CrossQuery` source is about 6x faster, the JSON Schema of a source schema is now converted once per schema instance.

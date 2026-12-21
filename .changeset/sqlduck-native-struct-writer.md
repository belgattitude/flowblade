---
"@flowblade/sqlduck": minor
---

perf(sqlduck): `NativeChunkAppenderStrategy` writes STRUCT columns natively

STRUCT columns, nested structs and lists of structs included, are written in
the native DuckDB vectors: each field goes to its child vector through the
writer of its type. On a nested structs schema (a customer struct with address
and geo structs, a list of order line structs) the load is 1.5x faster than
`ChunkAppenderStrategy` on Node.js and 1.9x on Bun, it was about as fast
before. A struct with a field that has no native writer (ie: `HUGEINT`) is
still written by node-api.

The native writer accepts plain objects and `DuckDBStructValue`s, ignores
extra keys and inherited properties, and rejects other values with the
`createStructConverter` error. Struct objects reused between rows are copied
when the row is read, like Dates and arrays.

Also fixed: `DuckValueConverter.toList` (lists of strings, numbers, booleans
and bigints) now copies the array, so a producer reusing it between rows no
longer changes rows already read with `ChunkAppenderStrategy`,
`RowAppenderStrategy` and `PreparedInsertStrategy`. It also accepts a
`DuckDBListValue`.

The loader benchmark gets a nested structs profile.

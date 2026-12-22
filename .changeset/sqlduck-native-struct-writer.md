---
"@flowblade/sqlduck": minor
---

perf(sqlduck): `NativeChunkAppenderStrategy` writes STRUCT columns natively

STRUCT columns, nested structs and lists of structs included, are written in the native DuckDB vectors: each field goes to its child vector through the writer of its type. On a nested structs schema (a customer struct with address and geo structs, a list of order line structs) the load is 1.5x faster than `ChunkAppenderStrategy` on Node.js and 1.8x on Bun, it was about as fast before.

Every type a Zod schema maps to now has a native writer, so no column of a Zod loaded table falls back to node-api any more:

- `DECIMAL` of every width: 1-4 (int16), 5-9 (int32) and 19-38 (int128), next to 10-18 (int64). Numbers are scaled with the same rounding and range checks as `createDecimalConverter`.
- `HUGEINT` and `UHUGEINT`: safe integers are written without a BigInt, other values go through `toBigInt`.
- `VARIANT`: encoded by node-api's own variant vector for that vector only, so a struct or list holding a VARIANT stays native for its other fields.

The full supported schema (which has `HUGEINT` and `DECIMAL(38,10)` columns) loads about 6% faster with the native strategy. The other DuckDB types (ie: `TIME`, `BLOB`, `MAP`), only reachable from a session opened directly with them, are still written by node-api.

The struct writer accepts plain objects and `DuckDBStructValue`s, ignores extra keys and inherited properties, and rejects other values with the `createStructConverter` error. Struct objects and `DuckDBStructValue`s reused between rows are copied when the row is read, like Dates and arrays, with every strategy.

Also fixed: `DuckValueConverter.toList` (lists of strings, numbers, booleans and bigints) now copies the array, so a producer reusing it between rows no longer changes rows already read with `ChunkAppenderStrategy`, `RowAppenderStrategy` and `PreparedInsertStrategy`. It also accepts a `DuckDBListValue`, whose items are copied too.

A `DuckDBDecimalValue` given to the native strategy must now have the scale of its DECIMAL column and fit in its width, an error is thrown otherwise. Its digits were stored as is: 1.234 became 123.4 in a `DECIMAL(4,1)` column. A bigint given for a DECIMAL column (its scaled value) must also fit in the width, with every strategy: it was stored without a check.

The loader benchmark gets a nested structs profile.

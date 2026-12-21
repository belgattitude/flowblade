---
"@flowblade/sqlduck": minor
---

`NativeChunkAppenderStrategy` is faster: its loads take about 20-25% less time on Node and 20-35% less on Bun in `bench/loader-strategies.bench.ts`, it is now ~1.9x faster than `ChunkAppenderStrategy` on simple columns and ~1.5x (Node) to 2x (Bun) on the full supported schema. The columns it writes natively now get the values of the rows as is, and the writer converts them itself: ISO strings, Dates, safe integers and dashed uuids are written without a BigInt or a DuckDB value per item (TIMESTAMP, TIMESTAMP_MS, DATE, BIGINT, UBIGINT, DECIMAL widths 10-18, UUID, ENUM and lists of them). Any other input goes through the same converter as before, so the accepted values and the errors don't change.

`LoadStrategy` gets an optional `getRawValueColumns(columnTypes)`: the columns it flags are passed to the strategy as is, instead of being converted by the loader.

A `DuckDBListValue` given as the value of a list column whose items need a conversion (ie: `TIMESTAMP[]`, `UUID[]`) is now converted item by item, it was written as `[NULL]`.

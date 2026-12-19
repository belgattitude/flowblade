---
"@flowblade/sqlduck": minor
---

Faster VARCHAR column writing in `NativeChunkAppenderStrategy`, without one native call per string: strings of up to 12 UTF-8 bytes (ASCII and 2 bytes characters) are written inline in the DuckDB vector, and the others (ean13 barcodes, uuids, long text) point in one heap string assigned once per chunk. About 4-10x faster on columns of short strings and 2-4x on long ones. Falls back to a native call per string for strings that aren't well formed UTF-16. New option `fastStrings` (default `true`) to disable it.

---
"@flowblade/source-duckdb": patch
---

fix(source-duckdb): aborting a query doesn't stop a stream open on the same connection any more (#1659)

DuckDB refuses a query while a stream is open on its connection (`Resource In Use Error`). When this query was aborted at the same time, the stream failed with `INTERRUPT Error: Interrupted!` at its next read.

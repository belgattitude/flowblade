---
"@flowblade/sqlduck": patch
---

Fix the DSN of a DuckDB database whose path contains an `=`, ie: `duckdb://filesystem/db?path=/data/dt=2026-01/a.db`

The path was cut to `/data/dt`. Also, a malformed `%` in a DSN is now a validation error of `duckDsnZodSchema` and `duckDsnValibotSchema`, instead of a thrown `URIError`.

Updates `@httpx/dsn-parser` to 1.14.0, `@httpx/assert` to 0.20.0 and `@httpx/plain-object` to 2.5.0.

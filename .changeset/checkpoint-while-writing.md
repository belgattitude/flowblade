---
"@flowblade/sqlduck": patch
---

fix(sqlduck): no warning when DuckDB refuses a checkpoint because another connection is writing

It happens with several connections, ie: a `CrossQuery` with a `DuckdbConnectionManager` and `storage: { database }`. The rows are loaded, the refusal is now logged at the `debug` level. The other failures of a checkpoint still log a warning.

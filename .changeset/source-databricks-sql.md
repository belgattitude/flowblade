---
"@flowblade/source-databricks-sql": minor
---

New `@flowblade/source-databricks-sql` package: a Databricks SQL datasource built on `@databricks/sql`. Run statements from the `sql` tag (values are sent as positional parameters), get a `QResult` (`query`, `queryOne`) or throw (`queryOrThrow`, `queryOneOrThrow`), stream rows by chunks, and cancel running statements with an `AbortSignal`. Transactions aren't supported by the driver.

# @flowblade/source-databricks-sql

## 0.1.0

### Minor Changes

- [#1598](https://github.com/belgattitude/flowblade/pull/1598) [`795e08c`](https://github.com/belgattitude/flowblade/commit/795e08c83fe96aa0f45c856556785d19bfb0569d) Thanks [@belgattitude](https://github.com/belgattitude)! - New `@flowblade/source-databricks-sql` package: a Databricks SQL datasource built on `@databricks/sql`. Run statements from the `sql` tag (values are sent as positional parameters), get a `QResult` (`query`, `queryOne`) or throw (`queryOrThrow`, `queryOneOrThrow`), stream rows by chunks, and cancel running statements with an `AbortSignal`. Transactions aren't supported by the driver.

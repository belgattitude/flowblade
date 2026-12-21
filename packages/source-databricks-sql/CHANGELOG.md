# @flowblade/source-databricks-sql

## 0.2.0

### Minor Changes

- [#1602](https://github.com/belgattitude/flowblade/pull/1602) [`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869) Thanks [@belgattitude](https://github.com/belgattitude)! - Raise the minimum supported Node.js version to 22.23 (`engines.node` is now `>=22.23.0`, it was `>=22.18.0`). Node 24 and 26 are unaffected. No API change.

### Patch Changes

- Updated dependencies [[`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869)]:
  - @flowblade/core@0.14.0
  - @flowblade/sql-tag@0.6.0

## 0.1.0

### Minor Changes

- [#1598](https://github.com/belgattitude/flowblade/pull/1598) [`795e08c`](https://github.com/belgattitude/flowblade/commit/795e08c83fe96aa0f45c856556785d19bfb0569d) Thanks [@belgattitude](https://github.com/belgattitude)! - New `@flowblade/source-databricks-sql` package: a Databricks SQL datasource built on `@databricks/sql`. Run statements from the `sql` tag (values are sent as positional parameters), get a `QResult` (`query`, `queryOne`) or throw (`queryOrThrow`, `queryOneOrThrow`), stream rows by chunks, and cancel running statements with an `AbortSignal`. Transactions aren't supported by the driver.

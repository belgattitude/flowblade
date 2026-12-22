# @flowblade/source-knex

## 1.1.1

### Patch Changes

- Updated dependencies [[`412bec1`](https://github.com/belgattitude/flowblade/commit/412bec158dac972fc2100756b85fc4ebf4b41624)]:
  - @flowblade/core@0.15.0

## 1.1.0

### Minor Changes

- [#1602](https://github.com/belgattitude/flowblade/pull/1602) [`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869) Thanks [@belgattitude](https://github.com/belgattitude)! - Raise the minimum supported Node.js version to 22.23 (`engines.node` is now `>=22.23.0`, it was `>=22.18.0`). Node 24 and 26 are unaffected. No API change.

### Patch Changes

- Updated dependencies [[`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869)]:
  - @flowblade/core@0.14.0

## 1.0.1

### Patch Changes

- Updated dependencies [[`f203cc5`](https://github.com/belgattitude/flowblade/commit/f203cc529dc5569d259df6e120c5dc89ce4f069d)]:
  - @flowblade/core@0.13.0

## 1.0.0

### Major Changes

- [#1592](https://github.com/belgattitude/flowblade/pull/1592) [`df984b4`](https://github.com/belgattitude/flowblade/commit/df984b48259d017e4e5c104d32a2b3a69e96e2b5) Thanks [@belgattitude](https://github.com/belgattitude)! - First stable release: `@flowblade/source-knex` 1.0.0. The API (`KnexDatasource`: `query`, `queryOrThrow`, `queryOne`, `queryOneOrThrow`, `stream`, transactions and savepoints) now follows semver. Its `stream()` throws `QErrors.QueryFailed` / `QErrors.Aborted` like the other datasources.

### Minor Changes

- [#1591](https://github.com/belgattitude/flowblade/pull/1591) [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03) Thanks [@belgattitude](https://github.com/belgattitude)! - `KnexDatasource.stream()` now throws a `QErrors.QueryFailed` (driver error as cause) when the query fails, and a `QErrors.Aborted` (abort reason as cause) when aborted with `signal`, like the Kysely and DuckDB datasources and the `DatasourceInterface` contract. It used to throw a plain `Error` ("Streaming query ... failed: ...").

### Patch Changes

- [#1591](https://github.com/belgattitude/flowblade/pull/1591) [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03) Thanks [@belgattitude](https://github.com/belgattitude)! - `@flowblade/core/datasource` exports helpers to implement a datasource: `getErrorMessage`, `combineSignals`, `createQueryFailure`, `createStreamError`, `createSpanLogger`, `createSavepointName` and `isDriverTransactionConflict`. The Kysely, Knex and DuckDB datasources use them instead of their own copies, no behavior change except that a thrown string is now kept as the error message by Knex and Kysely (it was "Unknown error").

- [#1591](https://github.com/belgattitude/flowblade/pull/1591) [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03) Thanks [@belgattitude](https://github.com/belgattitude)! - JSDoc fixes (misplaced and missing docs in the adapters and `QMeta`). `source-knex` no longer copies the query bindings twice per query. `source-duckdb` resolves the connection lock state once per query instead of three times.
- Updated dependencies [[`4f03e26`](https://github.com/belgattitude/flowblade/commit/4f03e267ea965264eefbd29a3c4a86a290efde73), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03), [`2bc140e`](https://github.com/belgattitude/flowblade/commit/2bc140e150ab1658c8437ae662b98b185e6afc03)]:
  - @flowblade/core@0.12.0

## 0.1.3

### Patch Changes

- Updated dependencies [[`36cda40`](https://github.com/belgattitude/flowblade/commit/36cda40d8dbcc4f23e6a51ac5b4c89debd4231a9)]:
  - @flowblade/core@0.11.0

## 0.1.2

### Patch Changes

- [#1545](https://github.com/belgattitude/flowblade/pull/1545) [`b1f9ac4`](https://github.com/belgattitude/flowblade/commit/b1f9ac4325b3e8cdc6e7b9b6c3ed3421b3dc395a) Thanks [@belgattitude](https://github.com/belgattitude)! - Update to logtape to "@logtape/logtape": "^2.4.3"

## 0.1.1

### Patch Changes

- [#1543](https://github.com/belgattitude/flowblade/pull/1543) [`1d35b9b`](https://github.com/belgattitude/flowblade/commit/1d35b9b288bb6f34ba6662f9578f21886a51e5bb) Thanks [@belgattitude](https://github.com/belgattitude)! - No code change: re-release through the CI workflow with npm trusted publishing (first version published manually).
- Updated dependencies [[`1d35b9b`](https://github.com/belgattitude/flowblade/commit/1d35b9b288bb6f34ba6662f9578f21886a51e5bb)]:
  - @flowblade/core@0.10.2

## 0.1.0

### Minor Changes

- [#1542](https://github.com/belgattitude/flowblade/pull/1542) [`4d565aa`](https://github.com/belgattitude/flowblade/commit/4d565aafeddc62169cbc85db3b214c1da26f46c9) Thanks [@belgattitude](https://github.com/belgattitude)! - New `@flowblade/source-knex` package: a Flowblade datasource for Knex (`KnexDatasource`) with `query`, `queryOrThrow`, `queryOne`, `queryOneOrThrow`, `stream`, transactions (isolation level, access mode, retry on conflicts) and savepoints, with the same `QResult`, error and metadata contracts as the Kysely and DuckDB datasources.

### Patch Changes

- Updated dependencies [`0f019c7`]:
  - @flowblade/core@0.10.1

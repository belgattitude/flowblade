# @flowblade/source-knex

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

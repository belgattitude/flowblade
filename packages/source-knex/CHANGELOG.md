# @flowblade/source-knex

## 0.1.0

### Minor Changes

- [#1542](https://github.com/belgattitude/flowblade/pull/1542) [`4d565aa`](https://github.com/belgattitude/flowblade/commit/4d565aafeddc62169cbc85db3b214c1da26f46c9) Thanks [@belgattitude](https://github.com/belgattitude)! - New `@flowblade/source-knex` package: a Flowblade datasource for Knex (`KnexDatasource`) with `query`, `queryOrThrow`, `queryOne`, `queryOneOrThrow`, `stream`, transactions (isolation level, access mode, retry on conflicts) and savepoints, with the same `QResult`, error and metadata contracts as the Kysely and DuckDB datasources.

### Patch Changes

- Updated dependencies [`0f019c7`]:
  - @flowblade/core@0.10.1

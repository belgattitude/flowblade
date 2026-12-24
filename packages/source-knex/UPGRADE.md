# Upgrade guide: @flowblade/source-knex

Breaking changes and how to migrate, by version. See the [CHANGELOG](./CHANGELOG.md) for all changes.

## Unreleased

### Knex 3.3 or newer

The `knex` peer dependency is now `^3.3.0`. Update it first:

```bash
pnpm add knex@^3.3.0
```

See the [Knex releases](https://github.com/knex/knex/releases) for its own changes.

### Aborted streams are cancelled on the database

On Postgres and MySQL, the query of a stream that is aborted, times out or is left early no longer runs until its end: Knex opens a connection to cancel it. Nothing to change. The transactions keep the previous behavior.

## 1.4.0

### Column model of the results

`meta.columnModel` is now set on Postgres, MySQL and SQL Server. It is part of `JSON.stringify(meta)`: set `includeColumns: false` in `defaultOptions.query` to keep the previous output. See [the documentation](https://flowblade.pages.dev/docs/core/column-model).

## 1.3.0

### New `retry` options

`maxAttempts`, `baseDelayMs`, `maxDelayMs` and `shouldRetry` replace `maxRetries` and `delayMs`, which still work but are deprecated. The default delay between two attempts changes. See the [core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#new-retry-options).

## 1.2.0

### `QUERY_CONFLICT` error code

A deadlock or a serialization failure outside of a transaction is now a `QUERY_CONFLICT` instead of a `QUERY_FAILED`. See the [core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#new-query_conflict-error-code) for what to change.

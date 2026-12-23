# Upgrade guide: @flowblade/source-knex

Breaking changes and how to migrate, by version. See the [CHANGELOG](./CHANGELOG.md) for all changes.

## Unreleased

### `QUERY_CONFLICT` error code

A deadlock or a serialization failure outside of a transaction is now a `QUERY_CONFLICT` instead of a `QUERY_FAILED`. See the [core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#new-query_conflict-error-code) for what to change.

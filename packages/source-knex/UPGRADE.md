# Upgrade guide: @flowblade/source-knex

Breaking changes and how to migrate, by version. See the [CHANGELOG](./CHANGELOG.md) for all changes.

## 1.7.0

### The deprecated APIs of core are removed

`maxRetries` and `delayMs` of `retry` are removed. **Migrate**: see the [core upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md#the-deprecated-apis-are-removed).

## 1.6.0

### `tx` is refused in the callback of a savepoint

Undoing a savepoint also undid the queries that the transaction ran next to it, without an error. A savepoint now runs alone in its transaction:

- In its callback, a query of `tx` fails with "The savepoint of this callback is still open", and the transaction can't be committed. **Migrate**: use the datasource given to the callback.
- Elsewhere, the other queries and savepoints of `tx` wait for its end. `Promise.all()` of several savepoints runs them one after the other. **Migrate**: in the callback, don't wait for a query of `tx` started outside, they would wait for each other.

```diff
  await tx.savepoint(async (sp) => {
-   await tx.queryOrThrow(query);
+   await sp.queryOrThrow(query);
  });
```

The transaction also waits for the savepoints that aren't awaited before its commit: one that never ends now blocks it, unless its `signal` aborts.

## 1.5.0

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

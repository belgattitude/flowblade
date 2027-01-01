---
"@flowblade/core": minor
"@flowblade/source-bun-sql": minor
"@flowblade/source-databricks-sql": minor
"@flowblade/source-duckdb": minor
"@flowblade/source-knex": minor
"@flowblade/source-kysely": minor
---

Breaking: the deprecated APIs of `@flowblade/core` are removed

| Removed | Use instead |
| --- | --- |
| `retry: { maxRetries: 3 }` | `retry: { maxAttempts: 4 }`, the first attempt is counted |
| `retry: { delayMs }` | `baseDelayMs` and `maxDelayMs` |
| `createExponentialBackoff()`, `ExponentialBackoffOptions`, `BackoffJitter` | `baseDelayMs` and `maxDelayMs` |
| `TransactionRetryOptions` | `DatasourceRetryOptions` |
| `result.getOrThrow()` | `ds.queryOrThrow()` or `ds.queryOneOrThrow()` |
| `columns` of a SQL span and of `createSqlSpan()`, `QMetaSqlColumn` | `meta.columnModel` |
| `new QMeta({ cm })` | `new QMeta({ columnModel })` |

In JavaScript, `maxRetries` and `delayMs` are now ignored without an error: `retry: { maxRetries: 0 }` would run up to 4 attempts, use `retry: false`. See the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md).

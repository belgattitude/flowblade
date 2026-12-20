---
"@flowblade/source-knex": major
---

First stable release: `@flowblade/source-knex` 1.0.0. The API (`KnexDatasource`: `query`, `queryOrThrow`, `queryOne`, `queryOneOrThrow`, `stream`, transactions and savepoints) now follows semver. Its `stream()` throws `QErrors.QueryFailed` / `QErrors.Aborted` like the other datasources.

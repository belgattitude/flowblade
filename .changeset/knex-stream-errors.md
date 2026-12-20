---
"@flowblade/source-knex": minor
---

`KnexDatasource.stream()` now throws a `QErrors.QueryFailed` (driver error as cause) when the query fails, and a `QErrors.Aborted` (abort reason as cause) when aborted with `signal`, like the Kysely and DuckDB datasources and the `DatasourceInterface` contract. It used to throw a plain `Error` ("Streaming query ... failed: ...").

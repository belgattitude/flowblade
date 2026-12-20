---
"@flowblade/source-duckdb": minor
---

New `includeColumns` option (default `true`) to skip the `columns` of the sql span: per query (`query()`, `queryOrThrow()`, `queryOne()`, `queryOneOrThrow()`, `stream()`), or for the datasource with `defaultOptions.query.includeColumns`, the query option wins. New exported types `DuckdbQueryOptions`, `DuckdbQueryStreamOptions` and `DuckdbDatasourceDefaultOptions`.

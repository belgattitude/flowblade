---
"@flowblade/core": minor
"@flowblade/source-databricks-sql": minor
"@flowblade/source-duckdb": minor
"@flowblade/source-knex": minor
"@flowblade/source-kysely": minor
---

feat: `ds.features.streamCancellation` tells if the query of an aborted `stream()` can be stopped on the database

Your own datasources must set it when they declare their `features`, see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/core/UPGRADE.md).

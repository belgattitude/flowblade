---
"@flowblade/core": patch
"@flowblade/source-bun-sql": patch
"@flowblade/source-databricks-sql": patch
"@flowblade/source-duckdb": patch
"@flowblade/source-knex": patch
"@flowblade/source-kysely": patch
"@flowblade/sql-tag-format": patch
"@flowblade/sql-tag": patch
"@flowblade/sqlduck": patch
---

Smaller packages: the JSDoc is removed from the JavaScript files

It stays in the types (`.d.ts`), so your editor still shows it. The size of your bundles doesn't change.

| Package | JavaScript files | Download |
| --- | --- | --- |
| `core` | 115.6 kB → 66.8 kB (-42%) | 95.3 kB → 82.1 kB (-14%) |
| `source-bun-sql` | 30.7 kB → 19.8 kB (-36%) | 16.3 kB → 14.5 kB (-11%) |
| `source-databricks-sql` | 16.5 kB → 8.5 kB (-48%) | 14.8 kB → 13.9 kB (-6%) |
| `source-duckdb` | 99.2 kB → 58.0 kB (-42%) | 78.3 kB → 66.2 kB (-15%) |
| `source-knex` | 38.0 kB → 24.4 kB (-36%) | 26.9 kB → 22.4 kB (-17%) |
| `source-kysely` | 60.0 kB → 34.1 kB (-43%) | 61.0 kB → 53.7 kB (-12%) |
| `sql-tag-format` | 3.2 kB → 1.1 kB (-64%) | 10.5 kB → 9.9 kB (-6%) |
| `sql-tag` | 23.4 kB → 10.8 kB (-54%) | 28.1 kB → 25.0 kB (-11%) |
| `sqlduck` | 297.3 kB → 212.5 kB (-29%) | 182.4 kB → 155.2 kB (-15%) |

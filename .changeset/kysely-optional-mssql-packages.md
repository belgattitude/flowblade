---
"@flowblade/source-kysely": patch
---

Fix the import of the package without `tarn` and `tedious`

They are only needed for SQL Server, but the package failed to load without them. `createKyselyMssqlDialect()` now loads them when it connects for the first time. When one is missing, the first query fails with a message that says what to install.

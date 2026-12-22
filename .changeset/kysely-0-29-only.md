---
"@flowblade/source-kysely": minor
---

BREAKING: drop Kysely 0.28, the `kysely` peer dependency is now `^0.29.7` (was `^0.28.10 || ^0.29.0`). Kysely 0.28 ignores the abort signals, and before 0.29.7 a transaction whose `begin` or `rollback` fails never gives its connection back to the pool. See the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/source-kysely/UPGRADE.md#unreleased).

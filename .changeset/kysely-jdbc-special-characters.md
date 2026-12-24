---
"@flowblade/source-kysely": minor
---

Fix `TediousConnUtils.fromJdbcDsn()` with special characters in the values, ie: a password with `@`, `&`, `=` or `%`

The password `a&b=c` was cut to `a`, and `p@ss` failed. The values are now used as they are written. If you encoded a password to avoid this (`a%40b` for `a@b`), write the real one: it isn't decoded anymore. See the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/source-kysely/UPGRADE.md#1190).

Updates `@httpx/dsn-parser` to 1.14.0, `@httpx/assert` to 0.20.0 and `@httpx/plain-object` to 2.5.0.

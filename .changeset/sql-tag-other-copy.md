---
"@flowblade/sql-tag": patch
---

`sql` and `sql.join` accept a fragment built by **another copy of the library** (ie: the `ref` of a `CrossDatabase` shared between routes that the bundler built separately, or after a hot reload). Such a fragment wasn't an instance of the `Sql` class of the copy running the template, and was bound as a parameter instead of being inlined (`FROM $1`). Plain objects that only look similar are still bound.

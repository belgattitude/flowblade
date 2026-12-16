---
"@flowblade/core": minor
---

`QMetaMaterializationSpan` gets three optional fields: `alias` (the name of the source the table was materialized from), `sourceDatabase` (the database it was loaded from, ie: `kysely/pg`) and `origin` (`loaded`, `cache-miss`, `cache-hit` or `cache-shared`). Existing spans are unchanged.

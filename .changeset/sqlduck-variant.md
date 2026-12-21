---
"@flowblade/sqlduck": minor
"@flowblade/source-duckdb": minor
---

Update `@duckdb/node-api` to `2.0.1-r.2` (the peer range is now `^2.0.1-r.2`).

`@flowblade/sqlduck` can now load VARIANT columns, with every load strategy: use `zodCodecs.variant` (or `.meta({ duckdbType: "VARIANT" })`) in the Zod schema. Values can be a boolean, finite number, bigint or string (the type is inferred: integral numbers outside the int64 range are stored as `DOUBLE`, bigints outside the HUGEINT range as `BIGNUM`), or a `DuckDBVariantValue` built with `variantValue(value, type)`. A bare `Date`, array or object is rejected as its DuckDB type is ambiguous, and so is `variantValue(null)` (use `null`). The row type of a `zodCodecs.variant` field is `VariantInput`. `DuckValueConverter.toVariant` is added.

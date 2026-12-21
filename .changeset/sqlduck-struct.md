---
"@flowblade/sqlduck": minor
---

Nested objects in a Zod schema are now mapped to DuckDB `STRUCT` columns (they used to throw): `z.strictObject({ address: z.strictObject({ street: z.string() }) })` creates `address STRUCT("street" VARCHAR)`. Objects can be nested and put in arrays (`STRUCT(...)[]`), and fields are inferred like columns. Loading works with every strategy. An object without fields, or `z.record`, still throws.

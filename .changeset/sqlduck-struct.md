---
"@flowblade/sqlduck": minor
---

Nested objects in a Zod schema are now mapped to DuckDB `STRUCT` columns (they used to throw): `z.strictObject({ address: z.strictObject({ street: z.string() }) })` creates `address STRUCT("street" VARCHAR)`. Objects can be nested and put in arrays (`STRUCT(...)[]`), and fields are inferred like columns. Named objects (`.meta({ id })`) are resolved, recursive ones throw. Loading works with every strategy.

An object that accepts extra keys (`.catchall(...)`, `z.looseObject(...)`), an object without fields and `z.record(...)` throw, as a `STRUCT` has a fixed set of fields.

Array items now honor their own `.meta({ duckdbType })`: `z.array(z.number().meta({ duckdbType: "DOUBLE" }))` creates a `DOUBLE[]` column (it used to be inferred as `BIGINT[]`), and `z.array(zodCodecs.variant)` a `VARIANT[]` column.

The loader row type recurses into nested objects and arrays, so a struct field using a codec accepts its input type (ie: a `bigint` for `zodCodecs.bigintToString`), and `ensureZodTableSchema` accepts row types with nested objects.

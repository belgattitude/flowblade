import { DuckDBVariantValue } from "@duckdb/node-api";
import * as z from "zod";

/**
 * Values accepted by a VARIANT column: a `DuckDBVariantValue` (built with
 * `variantValue(value, type)`), or a boolean, number, bigint or string, whose
 * type is unambiguous enough to infer.
 */
export type VariantInput =
  | DuckDBVariantValue
  | boolean
  | number
  | bigint
  | string;

const isVariantInput = (value: unknown): value is VariantInput =>
  (value instanceof DuckDBVariantValue && value.value !== null) ||
  typeof value === "boolean" ||
  typeof value === "string" ||
  typeof value === "bigint" ||
  (typeof value === "number" && Number.isFinite(value));

const variantInputSchema = z.custom<VariantInput>(isVariantInput, {
  error:
    "Expected a DuckDBVariantValue, boolean, finite number, bigint or string. Wrap other values with variantValue(value, type)",
});
const variantOutputSchema = z.unknown().meta({
  duckdbType: "VARIANT",
}) as z.ZodType<VariantInput, VariantInput>;

export const zodCodecs = {
  dateToString: z.codec(
    z.date(), // input schema: Date object
    z.iso.datetime(), // output schema: ISO date string
    {
      decode: (date) => date.toISOString(),
      encode: (isoString) => new Date(isoString),
    }
  ),
  bigintToString: z.codec(
    z.bigint(), // input schema
    z.string().meta({
      format: "int64",
    }),
    {
      decode: (bigint) => bigint.toString(),
      encode: BigInt,
    }
  ),
  /**
   * A VARIANT column. The value carries its own DuckDB type, so a bare `Date`,
   * array or object is rejected: wrap it with `variantValue(value, type)`.
   *
   * @example
   * ```typescript
   * import { STRUCT, VARCHAR, structValue, variantValue } from "@duckdb/node-api";
   *
   * const schema = z.strictObject({
   *   id: z.int32(),
   *   payload: zodCodecs.variant,
   *   optional_payload: z.nullable(zodCodecs.variant),
   * });
   *
   * const rows = [
   *   { id: 1, payload: "text", optional_payload: null },
   *   {
   *     id: 2,
   *     payload: variantValue(structValue({ k: "n" }), STRUCT({ k: VARCHAR })),
   *     optional_payload: 42,
   *   },
   * ];
   * ```
   */
  variant: z.codec(variantInputSchema, variantOutputSchema, {
    decode: (value) => value,
    encode: (value) => value,
  }),
} as const;

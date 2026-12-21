import type * as z from "zod";

// Keys of a nested object shape whose field is optional
type OptionalShapeKeys<TShape> = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [K in keyof TShape]: TShape[K] extends z.ZodOptional<any> ? K : never;
}[keyof TShape];

// 2. Recursive checker analyzing schema elements according to Zod v4 internal types
type MapRelaxedZodSchemaField<T extends z.ZodType> =
  // Identify ZodDate
  T extends z.ZodDate
    ? string | Date
    : // Identify your custom ZodIsoDate codec / brand
      T extends z.ZodISODate
      ? string | Date
      : // Unwrap Optional modifiers safely via Zod v4's internal '_def' footprint
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        T extends z.ZodOptional<any>
        ? MapRelaxedZodSchemaField<T["_def"]["innerType"]> | undefined
        : // Unwrap Nullable modifiers safely via Zod v4's internal '_def' footprint
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          T extends z.ZodNullable<any>
          ? MapRelaxedZodSchemaField<T["_def"]["innerType"]> | null
          : // Codecs accept their input (ie: bigint) or output (ie: string)
            // type. Only codecs: the input of other schemas can be `unknown`
            // (ie: z.coerce, z.preprocess).
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            T extends z.ZodCodec<any, any>
            ? z.input<T> | z.output<T>
            : // Recurse into nested records and arrays to expose codec input types.
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              T extends z.ZodObject<any>
              ? // Struct: optional fields stay optional keys, like `z.output`
                {
                  [
                    K in Exclude<
                      keyof T["shape"],
                      OptionalShapeKeys<T["shape"]>
                    >
                  ]: MapRelaxedZodSchemaField<T["shape"][K]>;
                } & {
                  [
                    K in OptionalShapeKeys<T["shape"]>
                  ]?: MapRelaxedZodSchemaField<T["shape"][K]>;
                }
              : // eslint-disable-next-line @typescript-eslint/no-explicit-any
                T extends z.ZodArray<infer TItem>
                ? TItem extends z.ZodType
                  ? MapRelaxedZodSchemaField<TItem>[]
                  : never
                : z.output<T>;

/**
 * Relaxed row type of a schema: Date properties accept `Date | string`, and
 * codecs accept both their input and output types.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type InferZodRelaxedDataSchema<out T extends z.ZodObject<any>> = {
  [K in keyof T["shape"]]: MapRelaxedZodSchemaField<T["shape"][K]>;
};

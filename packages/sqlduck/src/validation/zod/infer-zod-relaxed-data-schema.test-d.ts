import { expectTypeOf, describe, it } from "vitest";
import * as z from "zod";

import { zodCodecs, type VariantInput } from "../../utils/zod-codecs.ts";
import { ensureZodTableSchema } from "./ensure-zod-table-schema.ts";
import type { InferZodRelaxedDataSchema } from "./infer-zod-relaxed-data-schema.ts";

describe("InferZodRelaxedDataSchema", () => {
  it("should add string to date field", () => {
    const _userSchema = z.strictObject({
      id: z.string(),
      age: z.number(),
      createdAt: z.date(), // Native Date
      createdAtNullable: z.nullable(z.date()), // Native Date
      updatedAt: z.iso.date(), // Custom Codec
    });

    const record: InferZodRelaxedDataSchema<typeof _userSchema> = {
      createdAt: new Date(),
      createdAtNullable: new Date(),
      age: 10,
      updatedAt: new Date().toISOString(),
      // updatedAt: new Date(),
      id: "xxx",
    };

    expectTypeOf(record).toMatchObjectType<{
      createdAt: Date | string;
      createdAtNullable: Date | string | null;
      age: number;
      updatedAt: Date | string;
      id: string;
    }>();
  });

  it("should accept the input and output types of codecs only", () => {
    const _schema = z.strictObject({
      big: zodCodecs.bigintToString,
      bigNullable: z.nullable(zodCodecs.bigintToString),
      coerced: z.coerce.number(),
      piped: z.string().pipe(z.string()),
    });

    expectTypeOf<InferZodRelaxedDataSchema<typeof _schema>>().toEqualTypeOf<{
      big: bigint | string;
      bigNullable: bigint | string | null;
      // not unknown: z.coerce input is unknown
      coerced: number;
      piped: string;
    }>();
  });

  it("should recurse into nested objects and arrays", () => {
    const schema = z.strictObject({
      nested: z.strictObject({
        big: zodCodecs.bigintToString,
      }),
      items: z.array(
        z.strictObject({
          big: zodCodecs.bigintToString,
        })
      ),
      payload: zodCodecs.variant,
    });
    type Row = InferZodRelaxedDataSchema<typeof schema>;

    const record: Row = {
      nested: { big: 1n },
      items: [{ big: 2n }],
      payload: "text",
    };

    expectTypeOf(record.nested.big).toEqualTypeOf<bigint | string>();
    expectTypeOf<Row["items"][number]["big"]>().toEqualTypeOf<
      bigint | string
    >();
    expectTypeOf(record.payload).toEqualTypeOf<VariantInput>();

    const invalidRecord: Row = {
      nested: { big: 1n },
      items: [],
      // @ts-expect-error VARIANT rows cannot be bare objects
      payload: { a: 1 },
    };

    expectTypeOf(invalidRecord).toEqualTypeOf<Row>();
  });

  it("should keep optional fields of nested objects optional", () => {
    const schema = z.strictObject({
      nested: z.strictObject({
        name: z.string(),
        label: z.optional(z.string()),
      }),
    });
    type Row = InferZodRelaxedDataSchema<typeof schema>;
    const record: Row = { nested: { name: "a" } };

    expectTypeOf(record.nested.label).toEqualTypeOf<string | undefined>();

    // @ts-expect-error required nested fields stay required
    const invalid: Row = { nested: { label: "a" } };

    expectTypeOf(invalid).toEqualTypeOf<Row>();
  });

  it("should allow nested objects in ensureZodTableSchema", () => {
    const schema = ensureZodTableSchema<{
      nested: { name: string; tags: string[] };
    }>(
      z.strictObject({
        nested: z.strictObject({
          name: z.string(),
          tags: z.array(z.string()),
        }),
      })
    );

    expectTypeOf<z.output<typeof schema>>().toEqualTypeOf<{
      nested: { name: string; tags: string[] };
    }>();
  });
});

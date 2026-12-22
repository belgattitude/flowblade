import {
  BIGINT,
  BOOLEAN,
  DATE,
  DECIMAL,
  DOUBLE,
  ENUM,
  FLOAT,
  INTEGER,
  LIST,
  STRUCT,
  TIMESTAMP_MS,
  TINYINT,
  UUID,
  VARCHAR,
  VARIANT,
} from "@duckdb/node-api";
import type { DuckDBType } from "@duckdb/node-api";
import { duckdb as duckDbDialect, formatDialect } from "sql-formatter";
import { expectTypeOf, describe, expect, it } from "vitest";
import * as z from "zod";

import { testFullSupportedColumnsZodSchema } from "#tests/data/test-full-supported-columns-zod-schema.ts";

import { Table } from "../objects/table.ts";
import { zodCodecs } from "../utils/zod-codecs.ts";
import { duckMeta } from "../validation/zod/zod-duckdb-meta.ts";
import { getTableCreateFromZod } from "./get-table-create-from-zod.ts";

describe(getTableCreateFromZod, () => {
  describe("DDL", () => {
    describe("when create or replace is specified", () => {
      it("should return a valid create table from the schema", () => {
        const { ddl } = getTableCreateFromZod({
          table: new Table("test"),
          schema: testFullSupportedColumnsZodSchema,
          options: {
            create: "CREATE_OR_REPLACE",
          },
        });

        const duckdbFmtDialect = {
          dialect: duckDbDialect,
          useTabs: false,
          tabWidth: 2,
        };

        expect(formatDialect(ddl, duckdbFmtDialect)).toStrictEqual(
          formatDialect(
            `
               CREATE OR REPLACE TABLE test (
                id BIGINT PRIMARY KEY,
                name VARCHAR NOT NULL,
                email VARCHAR,
                js_number BIGINT NOT NULL,
                js_number_tinyint TINYINT NOT NULL,
                js_number_int32 INTEGER NOT NULL,
                js_float_float64 DOUBLE NOT NULL,
                js_float_float32 FLOAT NOT NULL,
                bignumber BIGINT,
                created_at TIMESTAMP_MS NOT NULL,
                is_active BOOLEAN,
                alt_uuid_v7 UUID NOT NULL,
                custom_type UUID NOT NULL,
                custom_date_only_type DATE NOT NULL,
                iso_date DATE NOT NULL,
                js_enum ENUM('a', 'b', 'c') NOT NULL,
                decimal_18_3 DECIMAL(18, 3) NOT NULL,
                list_of_strings_explicit VARCHAR[] NOT NULL,
                list_of_strings VARCHAR[] NOT NULL,
                list_of_enums ENUM('a', 'b')[] NOT NULL,
                list_of_bigints BIGINT[] NOT NULL,
                list_of_bigints_explicit BIGINT[] NOT NULL,                
                list_of_numbers BIGINT[] NOT NULL,
                list_of_int32s INTEGER[] NOT NULL,
                list_of_booleans BOOLEAN[] NOT NULL,
                list_of_float32s FLOAT[] NOT NULL,
                list_of_float64s DOUBLE[] NOT NULL
               )`,
            duckdbFmtDialect
          )
        );
      });
    });
  });

  describe("VARIANT columns", () => {
    it("should create VARIANT columns from zodCodecs.variant", () => {
      const { ddl, columnTypes } = getTableCreateFromZod({
        table: new Table("test"),
        schema: z.strictObject({
          id: z.int32(),
          payload: zodCodecs.variant,
          optional_payload: z.nullable(zodCodecs.variant),
        }),
      });

      expect(ddl).toContain("payload VARIANT NOT NULL");
      expect(ddl).toMatch(/optional_payload VARIANT\n/);
      expect(columnTypes.get("payload")).toBe(VARIANT);
      expect(columnTypes.get("optional_payload")).toBe(VARIANT);
    });

    it("should create a VARIANT column from the duckdbType meta", () => {
      const { ddl } = getTableCreateFromZod({
        table: new Table("test"),
        schema: z.strictObject({
          payload: z.string().meta(duckMeta({ duckdbType: "VARIANT" })),
        }),
      });

      expect(ddl).toContain("payload VARIANT NOT NULL");
    });

    it("should infer VARIANT array items", () => {
      const { columnTypes } = getTableCreateFromZod({
        table: new Table("test"),
        schema: z.strictObject({
          payloads: z.array(zodCodecs.variant),
        }),
      });

      expect(columnTypes.get("payloads")).toStrictEqual(LIST(VARIANT));
    });
  });

  describe("columnTypes", () => {
    it("should return the correct duckdb columnTypes", () => {
      const { columnTypes } = getTableCreateFromZod({
        table: new Table("test"),
        schema: testFullSupportedColumnsZodSchema,
      });

      expectTypeOf(columnTypes).toEqualTypeOf<
        Map<keyof z.infer<typeof testFullSupportedColumnsZodSchema>, DuckDBType>
      >();

      expect([...columnTypes.keys()]).toStrictEqual(
        Object.keys(testFullSupportedColumnsZodSchema.shape)
      );

      expectTypeOf(columnTypes.get("id")!).toEqualTypeOf<DuckDBType>();

      expect(columnTypes.get("js_number")).toBe(BIGINT);
      expect(columnTypes.get("name")).toBe(VARCHAR);

      expect(columnTypes).toStrictEqual(
        new Map<
          keyof z.infer<typeof testFullSupportedColumnsZodSchema>,
          DuckDBType
        >([
          ["id", BIGINT],
          ["name", VARCHAR],
          ["email", VARCHAR],
          ["js_number", BIGINT],
          ["js_number_tinyint", TINYINT],
          ["js_number_int32", INTEGER],
          ["js_float_float64", DOUBLE],
          ["js_float_float32", FLOAT],
          ["bignumber", BIGINT],
          ["created_at", TIMESTAMP_MS],
          ["is_active", BOOLEAN],
          ["alt_uuid_v7", UUID],
          ["custom_type", UUID],
          ["custom_date_only_type", DATE],
          ["iso_date", DATE],
          ["js_enum", ENUM(["a", "b", "c"])],
          ["decimal_18_3", DECIMAL(18, 3)],
          ["list_of_strings_explicit", LIST(VARCHAR)],
          ["list_of_strings", LIST(VARCHAR)],
          ["list_of_enums", LIST(ENUM(["a", "b"]))],
          ["list_of_bigints", LIST(BIGINT)],
          ["list_of_bigints_explicit", LIST(BIGINT)],
          ["list_of_numbers", LIST(BIGINT)],
          ["list_of_int32s", LIST(INTEGER)],
          ["list_of_float32s", LIST(FLOAT)],
          ["list_of_float64s", LIST(DOUBLE)],
          ["list_of_booleans", LIST(BOOLEAN)],
        ])
      );
    });
  });

  describe("When zod schema contains unsupported schemas", () => {
    it("should fail with an error", () => {
      const schema = z.object({
        mixed: z.union([z.string(), z.number()]),
      });

      expect(() =>
        getTableCreateFromZod({
          table: new Table("test_case"),
          // @ts-expect-error schema cannot contain a union
          schema,
        })
      ).toThrow("Cannot guess 'mixed' type");
    });

    it("should fail with nested arrays", () => {
      expect(() =>
        getTableCreateFromZod({
          table: new Table("test_case"),
          schema: z.object({ matrix: z.array(z.array(z.number())) }),
        })
      ).toThrow("The inferred duckdb array for 'matrix' is not supported");
    });
  });

  describe("When zod schema contains objects", () => {
    it("should create STRUCT columns, nested and in lists", () => {
      const { ddl, columnTypes } = getTableCreateFromZod({
        table: new Table("test"),
        schema: z.strictObject({
          id: z.int32(),
          address: z.strictObject({
            street: z.string(),
            zip: z.int32(),
            geo: z.strictObject({ lat: z.float64(), lng: z.float64() }),
          }),
          optional_address: z.nullable(z.strictObject({ city: z.string() })),
          contacts: z.array(
            z.strictObject({ email: z.email(), score: z.number() })
          ),
          tags: z.strictObject({ labels: z.array(z.string()) }),
        }),
      });

      expect(columnTypes.get("address")).toStrictEqual(
        STRUCT({
          street: VARCHAR,
          zip: INTEGER,
          geo: STRUCT({ lat: DOUBLE, lng: DOUBLE }),
        })
      );
      expect(columnTypes.get("contacts")).toStrictEqual(
        LIST(STRUCT({ email: VARCHAR, score: BIGINT }))
      );
      expect(columnTypes.get("tags")).toStrictEqual(
        STRUCT({ labels: LIST(VARCHAR) })
      );
      expect(ddl).toContain(
        'address STRUCT("street" VARCHAR, "zip" INTEGER, "geo" STRUCT("lat" DOUBLE, "lng" DOUBLE)) NOT NULL'
      );
      expect(ddl).toContain('optional_address STRUCT("city" VARCHAR),');
      expect(ddl).toContain(
        'contacts STRUCT("email" VARCHAR, "score" BIGINT)[] NOT NULL'
      );
    });

    it("should apply the meta of a field", () => {
      const { columnTypes } = getTableCreateFromZod({
        table: new Table("test"),
        schema: z.strictObject({
          price: z.strictObject({
            amount: z.number().meta({ duckdbType: "DECIMAL(10,2)" }),
            id: z.uuid(),
          }),
        }),
      });

      expect(columnTypes.get("price")).toStrictEqual(
        STRUCT({ amount: DECIMAL(10, 2), id: UUID })
      );
    });

    it("should fail on an object without fields", () => {
      expect(() =>
        getTableCreateFromZod({
          table: new Table("test"),
          schema: z.strictObject({ empty: z.strictObject({}) }),
        })
      ).toThrow("The inferred duckdb struct for 'empty' has no properties");
    });

    it("should fail on a nested field that can't be inferred", () => {
      expect(() =>
        getTableCreateFromZod({
          table: new Table("test"),
          schema: z.strictObject({
            a: z.strictObject({
              b: z.strictObject({ c: z.union([z.string(), z.number()]) }),
            }),
          }),
        })
      ).toThrow("Cannot guess 'a.b.c' type");
    });

    it("should reject objects with catchall fields", () => {
      expect(() =>
        getTableCreateFromZod({
          table: new Table("test"),
          schema: z.strictObject({
            data: z.object({ name: z.string() }).catchall(z.string()),
          }),
        })
      ).toThrow(/additional properties/);
    });

    it("should preserve a struct field named __proto__", () => {
      const { columnTypes } = getTableCreateFromZod({
        table: new Table("test"),
        schema: z.strictObject({
          data: z.strictObject({ ["__proto__"]: z.string() }),
        }),
      });

      expect(columnTypes.get("data")).toStrictEqual(
        STRUCT({ ["__proto__"]: VARCHAR })
      );
    });

    it("should resolve named object definitions", () => {
      const { columnTypes } = getTableCreateFromZod({
        table: new Table("test"),
        schema: z.strictObject({
          data: z.strictObject({ name: z.string() }).meta({ id: "Data" }),
        }),
      });

      expect(columnTypes.get("data")).toStrictEqual(STRUCT({ name: VARCHAR }));
    });

    it("should resolve a nullable named object", () => {
      const { ddl, columnTypes } = getTableCreateFromZod({
        table: new Table("test"),
        schema: z.strictObject({
          data: z.nullable(
            z.strictObject({ name: z.string() }).meta({ id: "NullableData" })
          ),
        }),
      });

      expect(columnTypes.get("data")).toStrictEqual(STRUCT({ name: VARCHAR }));
      expect(ddl).not.toContain("NOT NULL");
    });

    it("should reject a recursive named object", () => {
      type Node = { name: string; child?: Node };
      const node: z.ZodType<Node> = z.strictObject({
        name: z.string(),
        get child() {
          return z.optional(node);
        },
      });

      expect(() =>
        getTableCreateFromZod({
          table: new Table("test"),
          schema: z.strictObject({ tree: node }) as never,
        })
      ).toThrow(/recursive/);
    });

    it("should infer array item types from metadata", () => {
      const { columnTypes } = getTableCreateFromZod({
        table: new Table("test"),
        schema: z.strictObject({
          values: z.array(z.number().meta({ duckdbType: "DOUBLE" })),
          big_values: z.array(zodCodecs.variant),
        }),
      });

      expect(columnTypes.get("values")).toStrictEqual(LIST(DOUBLE));
      expect(columnTypes.get("big_values")).toStrictEqual(LIST(VARIANT));
    });
  });

  describe("When duckdbType is an explicit DECIMAL(width,scale)", () => {
    it("should use the provided width and scale", () => {
      const { ddl, columnTypes } = getTableCreateFromZod({
        table: new Table("test"),
        schema: z.object({
          price: z.number().meta({ duckdbType: "DECIMAL(10,2)" }),
          rate: z.number().meta({ duckdbType: "DECIMAL(38, 10)" }),
          amount: z.number().meta({ duckdbType: "DECIMAL" }),
        }),
      });

      expect(columnTypes.get("price")).toStrictEqual(DECIMAL(10, 2));
      expect(columnTypes.get("rate")).toStrictEqual(DECIMAL(38, 10));
      expect(columnTypes.get("amount")).toStrictEqual(DECIMAL(18, 3));
      expect(ddl).toContain("price DECIMAL(10,2) NOT NULL");
      expect(ddl).toContain("rate DECIMAL(38,10) NOT NULL");
    });

    it.for(["DECIMAL(39,2)", "DECIMAL(0,0)", "DECIMAL(4,5)"])(
      "should fail when width or scale are out of range: %s",
      (duckdbType) => {
        expect(() =>
          getTableCreateFromZod({
            table: new Table("test"),
            schema: z.object({
              price: z.number().meta({ duckdbType: duckdbType as "DECIMAL" }),
            }),
          })
        ).toThrow(/Invalid duckdbType/);
      }
    );
  });

  describe("When duckdbCollate is set in the meta", () => {
    it("should add the COLLATE clause on VARCHAR columns", () => {
      const { ddl, columnTypes } = getTableCreateFromZod({
        table: new Table("test"),
        schema: z.object({
          name: z.string().meta({ duckdbCollate: "NOCASE" }),
          code: z
            .string()
            .nullable()
            .meta({ duckdbCollate: "NOCASE.NOACCENT" }),
          id: z.string().meta({ duckdbCollate: "en_US", primaryKey: true }),
        }),
      });

      expect(ddl).toContain("name VARCHAR COLLATE NOCASE NOT NULL");
      expect(ddl).toContain("code VARCHAR COLLATE NOCASE.NOACCENT");
      expect(ddl).toContain("id VARCHAR COLLATE en_US PRIMARY KEY");
      expect(columnTypes.get("name")).toStrictEqual(VARCHAR);
    });

    it("should work with duckMeta", () => {
      const { ddl } = getTableCreateFromZod({
        table: new Table("test"),
        schema: z.object({
          name: z.string().meta(duckMeta({ duckdbCollate: "NOCASE" })),
        }),
      });

      expect(ddl).toContain("name VARCHAR COLLATE NOCASE NOT NULL");
    });

    it.for(["NOCASE; DROP TABLE x", "", "no case", "'NOCASE'"])(
      "should fail on an invalid collation name: %j",
      (duckdbCollate) => {
        expect(() =>
          getTableCreateFromZod({
            table: new Table("test"),
            schema: z.object({
              name: z
                .string()
                .meta({ duckdbCollate: duckdbCollate as "NOCASE" }),
            }),
          })
        ).toThrow(/Invalid duckdbCollate/);
      }
    );

    it("should fail on non VARCHAR columns", () => {
      expect(() =>
        getTableCreateFromZod({
          table: new Table("test"),
          schema: z.object({ n: z.int32().meta({ duckdbCollate: "NOCASE" }) }),
        })
      ).toThrow(/only supported on VARCHAR/);
      expect(() =>
        getTableCreateFromZod({
          table: new Table("test"),
          schema: z.object({
            tags: z.array(z.string()).meta({ duckdbCollate: "NOCASE" }),
          }),
        })
      ).toThrow(/only supported on VARCHAR/);
    });
  });

  describe("When the zod schema uses multipleOf", () => {
    it("should infer the DECIMAL width and scale", () => {
      const { columnTypes } = getTableCreateFromZod({
        table: new Table("test"),
        schema: z.object({
          price: z.number().multipleOf(0.01).min(0).max(999.99),
          tiny: z.number().multipleOf(1e-7),
          huge: z.number().multipleOf(0.01).min(0).max(1e25),
          list: z.array(z.number().multipleOf(0.5)),
        }),
      });

      expect(columnTypes.get("price")).toStrictEqual(DECIMAL(18, 2));
      expect(columnTypes.get("tiny")).toStrictEqual(DECIMAL(18, 7));
      expect(columnTypes.get("huge")).toStrictEqual(DECIMAL(28, 2));
      expect(columnTypes.get("list")).toStrictEqual(LIST(DECIMAL(18, 1)));
    });
  });
});

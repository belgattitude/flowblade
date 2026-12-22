import type { DuckDBConnection } from "@duckdb/node-api";
import { DuckDBDecimalValue, listValue, structValue } from "@duckdb/node-api";
import { describe, expect } from "vitest";
import * as z from "zod";

import {
  createFullSupportedRow,
  loaderFullSupportedSchema,
} from "#tests/data/loader-full-supported-dataset.ts";
import { createDuckTest } from "#tests/utils/duck-test.ts";

import { Table } from "../../../objects/table.ts";
import { zodCodecs } from "../../../utils/zod-codecs.ts";
import { DuckTableLoader } from "../../duck-table-loader.ts";
import type { LoadStrategy } from "../../types.ts";
import { ChunkAppenderStrategy } from "../chunk-appender/chunk-appender-strategy.ts";
import {
  getNativeWriterColumns,
  loadDuckChunkBindings,
} from "./create-data-chunk-writer.ts";
import { NativeChunkAppenderStrategy } from "./native-chunk-appender-strategy.ts";

const it = createDuckTest({ threads: 1 });

const decimal = (type: `DECIMAL(${number},${number})`) =>
  z.number().meta({ duckdbType: type });
const hugeint = zodCodecs.bigintToString.meta({ duckdbType: "HUGEINT" });

/**
 * Every type a Zod schema maps to: the full supported schema, plus the
 * decimals of every storage size, variants and (nested) structs.
 */
const paritySchema = loaderFullSupportedSchema.extend({
  decimal_4_2: z.nullable(decimal("DECIMAL(4,2)")),
  decimal_9_3: z.nullable(decimal("DECIMAL(9,3)")),
  variant: z.nullable(zodCodecs.variant),
  list_of_decimals: z.array(decimal("DECIMAL(4,1)")),
  list_of_hugeints: z.nullable(z.array(hugeint)),
  list_of_variants: z.array(zodCodecs.variant),
  struct: z.nullable(
    z.strictObject({
      label: z.nullable(z.string()),
      at: z.nullable(zodCodecs.dateToString),
      huge: hugeint,
      amount: decimal("DECIMAL(38,10)"),
      any: z.nullable(zodCodecs.variant),
      inner: z.nullable(z.strictObject({ tags: z.array(z.string()) })),
    })
  ),
  list_of_structs: z.array(
    z.strictObject({ sku: z.string(), price: decimal("DECIMAL(9,2)") })
  ),
});

const pickVariant = (i: number) => [i, `v${i}`, i % 2 === 0, 2n ** 70n][i % 4]!;

const createParityRow = (i: number) => {
  return {
    ...createFullSupportedRow(i),
    decimal_4_2: i % 5 === 0 ? null : ((i % 19_999) - 9999) / 100,
    decimal_9_3: i % 6 === 0 ? null : (i * 7919 - 999_999) / 1000,
    variant: i % 7 === 0 ? null : pickVariant(i),
    list_of_decimals: Array.from(
      { length: i % 4 },
      (_, k) => (i % 900) + k / 10
    ),
    list_of_hugeints:
      i % 3 === 0
        ? null
        : Array.from({ length: i % 4 }, (_, k) => BigInt(i - k) * 2n ** 90n),
    list_of_variants: Array.from({ length: i % 3 }, (_, k) =>
      pickVariant(i + k)
    ),
    struct:
      i % 8 === 0
        ? null
        : {
            label: i % 2 === 0 ? null : `label ${i} é😀`,
            at: i % 9 === 0 ? null : new Date(i * 86_400_123),
            huge: -BigInt(i),
            amount: i + 0.125,
            any: i % 5 === 0 ? null : pickVariant(i),
            inner: i % 4 === 0 ? null : { tags: i % 3 === 0 ? [] : [`t${i}`] },
          },
    list_of_structs: Array.from({ length: i % 3 }, (_, k) => {
      return { sku: `sku-${i}-${k}`, price: i + k / 100 };
    }),
  };
};

const createStrategies = (
  chunkSize?: number
): [suffix: string, strategy: LoadStrategy][] => [
  ["chunk", new ChunkAppenderStrategy({ chunkSize })],
  ["native", new NativeChunkAppenderStrategy({ chunkSize })],
];

/**
 * Load the same rows with both strategies, in `<table>_chunk` and
 * `<table>_native`. `getRows` is called for each one: rows can be mutable.
 */
const loadBoth = async (params: {
  conn: DuckDBConnection;
  table: string;
  schema: z.ZodObject;
  getRows: () => Iterable<Record<string, unknown>>;
  chunkSize?: number;
}) => {
  const { conn, table, schema, getRows, chunkSize } = params;
  for (const [suffix, strategy] of createStrategies(chunkSize)) {
    await new DuckTableLoader({ conn, strategy }).load({
      table: new Table(`${table}_${suffix}`),
      schema,
      rows: getRows() as Generator<never>,
      mode: "createOrReplace",
    });
  }
  const read = async (sql: string) => {
    const reader = await conn.runAndReadAll(sql);
    return reader.getRowObjectsJson();
  };
  const readTable = async (suffix: string) => {
    return {
      columns: await read(`DESCRIBE ${table}_${suffix}`),
      rows: await read(`SELECT COLUMNS(*)::VARCHAR FROM ${table}_${suffix}`),
    };
  };
  return {
    chunk: await readTable("chunk"),
    native: await readTable("native"),
    read,
  };
};

// Without the bindings the native strategy writes with node-api, there is
// nothing to compare
describe.skipIf(loadDuckChunkBindings() === null)(
  "NativeChunkAppenderStrategy and ChunkAppenderStrategy parity",
  () => {
    it("should store the same table for every type a Zod schema maps to", async ({
      conn,
    }) => {
      // More than two chunks of 2048 rows, the last one is partial
      const count = 5000;
      const { chunk, native, read } = await loadBoth({
        conn,
        table: "parity_full",
        schema: paritySchema,
        *getRows() {
          for (let i = 0; i < count; i++) {
            yield createParityRow(i);
          }
        },
      });

      // Otherwise the comparison says nothing about the columns that fall back
      const appender = await conn.createAppender("parity_full_native");
      const types = Array.from({ length: appender.columnCount }, (_, k) =>
        appender.columnType(k)
      );
      appender.closeSync();

      expect(types).toHaveLength(Object.keys(paritySchema.shape).length);
      expect(getNativeWriterColumns(types)).not.toContain(false);
      expect(chunk.rows).toHaveLength(count);
      expect(native.columns).toStrictEqual(chunk.columns);
      expect(native.rows).toStrictEqual(chunk.rows);
      // The text of a variant doesn't tell its type
      await expect(
        read(`SELECT count(*)::INTEGER AS differences
              FROM parity_full_chunk c JOIN parity_full_native n USING (id)
              WHERE variant_typeof(c.variant) IS DISTINCT FROM variant_typeof(n.variant)`)
      ).resolves.toStrictEqual([{ differences: 0 }]);
    });

    it.for([1, 63, 64, 65])(
      "should store the same table with chunks of %i rows",
      async (chunkSize, { conn }) => {
        const { chunk, native } = await loadBoth({
          conn,
          table: `parity_size_${chunkSize}`,
          schema: paritySchema,
          getRows: () =>
            Array.from({ length: 130 }, (_, i) => createParityRow(i)),
          chunkSize,
        });

        expect(chunk.rows).toHaveLength(130);
        expect(native).toStrictEqual(chunk);
      }
    );

    it("should store the same table for the other accepted inputs", async ({
      conn,
    }) => {
      const { chunk, native } = await loadBoth({
        conn,
        table: "parity_inputs",
        schema: z.strictObject({
          seen_at: z.nullable(zodCodecs.dateToString),
          day: z.iso.date(),
          big: zodCodecs.bigintToString,
          huges: z.array(hugeint),
          floats: z.array(z.float32()),
          struct: z.strictObject({ floats: z.array(z.float32()) }),
        }),
        getRows: () => [
          {
            seen_at: "2025-01-02 03:04:05.678",
            day: new Date(0),
            big: "12",
            huges: new BigInt64Array([1n, -2n]),
            floats: new Float32Array([0.5, 1.5]),
            struct: { floats: new Float32Array([2.5]) },
          },
          {
            seen_at: 1_734_000_000_123,
            day: "2025-01-02T03:04:05Z",
            big: 34,
            huges: listValue([3n, null]),
            floats: listValue([3.5]),
            struct: structValue({ floats: listValue([4.5]) }),
          },
          {
            seen_at: undefined,
            day: "1969-12-31",
            big: -56n,
            huges: ["7", 8, 9n],
            floats: [],
            struct: { floats: [], unknown: 1 },
          },
        ],
      });

      expect(chunk.rows).toHaveLength(3);
      expect(native).toStrictEqual(chunk);
    });

    it.for<[string, z.ZodType, unknown, RegExp]>([
      ["a decimal overflow", decimal("DECIMAL(4,2)"), 100, /does not fit/],
      [
        "a decimal value of another scale",
        decimal("DECIMAL(4,1)"),
        new DuckDBDecimalValue(1234n, 10, 3),
        /createDecimalConverter|scale/,
      ],
      ["a fractional hugeint", hugeint, 1.5, /integer/i],
      ["an invalid date", z.iso.date(), "nope", /toDate/],
      ["an invalid uuid", z.uuid(), "nope", /convert|parse/i],
      ["an object as a variant", zodCodecs.variant, { a: 1 }, /toVariant/],
      [
        "a string as a struct",
        z.strictObject({ a: z.int32() }),
        "a",
        /createStructConverter/,
      ],
    ])("should both reject %s", async ([, type, value, message], { conn }) => {
      const messages: string[] = [];
      for (const [suffix, strategy] of createStrategies()) {
        const error: unknown = await new DuckTableLoader({ conn, strategy })
          .load({
            table: new Table(`parity_error_${suffix}`),
            schema: z.strictObject({ c: type }) as never,
            rows: [{ c: value }] as never,
            mode: "createOrReplace",
          })
          .catch((error_: unknown) => error_);
        messages.push(error instanceof Error ? error.message : String(error));
      }

      expect(messages).toStrictEqual([
        expect.stringMatching(message),
        expect.stringMatching(message),
      ]);
    });
  }
);

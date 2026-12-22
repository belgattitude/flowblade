import {
  BIGINT,
  BOOLEAN,
  DATE,
  DECIMAL,
  DOUBLE,
  DuckDBDataChunk,
  DuckDBDateValue,
  DuckDBDecimalValue,
  DuckDBTimeValue,
  DuckDBListValue,
  DuckDBTimestampMillisecondsValue,
  DuckDBTimestampValue,
  DuckDBUUIDValue,
  ENUM,
  FLOAT,
  HUGEINT,
  INTEGER,
  LIST,
  SMALLINT,
  TIME,
  TIMESTAMP,
  TIMESTAMP_MS,
  TINYINT,
  UBIGINT,
  UHUGEINT,
  UINTEGER,
  USMALLINT,
  UTINYINT,
  UUID,
  VARCHAR,
  VARIANT,
  STRUCT,
  listValue,
  structValue,
  variantValue,
} from "@duckdb/node-api";
import type { DuckDBType } from "@duckdb/node-api";
import { describe, expect, it, vi } from "vitest";

import { createDuckColumnConverters } from "../../../converter/create-duck-column-converters.ts";
import {
  createDataChunkWriter,
  getNativeWriterColumns,
  loadDuckChunkBindings,
} from "./create-data-chunk-writer.ts";

// Nulls around the uint64 validity word boundaries
const rowCount = 130;
const nullRows = new Set([0, 63, 64, 129]);

const columnsByType: [DuckDBType, (i: number) => unknown][] = [
  [BOOLEAN, (i) => i % 2 === 0],
  [TINYINT, (i) => (i % 256) - 128],
  [UTINYINT, (i) => i % 256],
  [SMALLINT, (i) => i * 250 - 32_768],
  [USMALLINT, (i) => i * 500],
  [INTEGER, (i) => (i - 65) * 33_000_000],
  [UINTEGER, (i) => i * 33_000_000],
  [BIGINT, (i) => BigInt(i - 65) * 70_000_000_000_000_000n],
  [UBIGINT, (i) => BigInt(i) * 140_000_000_000_000_000n],
  [FLOAT, (i) => i + 0.5],
  [DOUBLE, (i) => i / 3],
  [DATE, (i) => new DuckDBDateValue(i * 100 - 6000)],
  [
    TIMESTAMP,
    (i) => new DuckDBTimestampValue(BigInt(i - 65) * 86_400_123_456n),
  ],
  [
    TIMESTAMP_MS,
    (i) => new DuckDBTimestampMillisecondsValue(BigInt(i) * 86_400_123n),
  ],
  [
    DECIMAL(18, 3),
    (i) => new DuckDBDecimalValue(BigInt(i * 1001 - 50_000), 18, 3),
  ],
  [
    UUID,
    (i) =>
      DuckDBUUIDValue.fromUint128(
        0x0198f9b06f4a7c338f7a8f2a9b6f1a10n * BigInt(i + 1)
      ),
  ],
  [ENUM(["a", "b", "c"]), (i) => ["a", "b", "c"][i % 3]],
  [VARCHAR, (i) => (i % 5 === 0 ? "" : `value-${i}-${"x".repeat(i % 20)}`)],
  [
    LIST(VARCHAR),
    (i) => listValue(Array.from({ length: i % 4 }, (_, j) => `s${i}-${j}`)),
  ],
  [LIST(BIGINT), (i) => listValue(i % 7 === 0 ? [] : [BigInt(i), null, -1n])],
  [
    LIST(LIST(INTEGER)),
    (i) => listValue([listValue([i, i + 1]), null, listValue([])]),
  ],
  [
    STRUCT({
      n: INTEGER,
      s: VARCHAR,
      tags: LIST(VARCHAR),
      inner: STRUCT({ d: DATE, b: BIGINT }),
    }),
    (i) =>
      structValue({
        n: i,
        s: i % 3 === 0 ? null : `struct-${i}-${"y".repeat(i % 15)}`,
        tags: listValue(i % 4 === 0 ? [] : [`t${i}`, null]),
        inner:
          i % 5 === 0
            ? null
            : structValue({ d: new DuckDBDateValue(i), b: BigInt(i) * 3n }),
      }),
  ],
  [
    LIST(STRUCT({ sku: VARCHAR, qty: INTEGER })),
    (i) =>
      listValue(
        Array.from({ length: i % 3 }, (_, k) =>
          structValue({ sku: `sku-${i}-${k}`, qty: k })
        )
      ),
  ],
  [HUGEINT, (i) => (BigInt(i) - 60n) * 2n ** 100n],
  [UHUGEINT, (i) => BigInt(i) * 2n ** 120n],
  [DECIMAL(4, 1), (i) => new DuckDBDecimalValue(BigInt(i - 60), 4, 1)],
  [DECIMAL(9, 3), (i) => new DuckDBDecimalValue(BigInt(i) * 7_654_321n, 9, 3)],
  [
    DECIMAL(38, 10),
    (i) => new DuckDBDecimalValue((BigInt(i) - 60n) * 10n ** 35n, 38, 10),
  ],
  [
    VARIANT,
    (i) =>
      [variantValue(i), variantValue(`v${i}`), variantValue(i % 2 === 0)][
        i % 3
      ],
  ],
  [
    STRUCT({ h: HUGEINT, v: VARIANT, d: DECIMAL(4, 2) }),
    (i) =>
      structValue({
        h: BigInt(i) * 2n ** 90n,
        v: i % 4 === 0 ? null : variantValue(`s${i}`),
        d: new DuckDBDecimalValue(BigInt(i), 4, 2),
      }),
  ],
  [
    LIST(VARIANT),
    (i) => listValue([variantValue(i), null, variantValue(`l${i}`)]),
  ],
  // Not handled by the fast path, written by node-api
  [TIME, (i) => new DuckDBTimeValue(BigInt(i) * 1_000_000n)],
];

const types = columnsByType.map(([t]) => t);
const columns = columnsByType.map(([, fn]) =>
  Array.from({ length: rowCount }, (_, i) => (nullRows.has(i) ? null : fn(i)))
);
const nativeBindingsAvailable = loadDuckChunkBindings() !== null;

/**
 * Values as plain JSON data (bigints as strings), to compare them without
 * their classes and prototypes.
 */
const asPlainData = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (_key, v: unknown) =>
      typeof v === "bigint" ? `${v}n` : v
    )
  ) as unknown;

/**
 * The values decoded from the chunk memory: a chunk written by node-api
 * returns the values set in it as is (ie: a VARIANT without its type).
 */
const decodedColumns = (chunk: DuckDBDataChunk) =>
  new DuckDBDataChunk(chunk.chunk).getColumns();

const writeWith = (
  writer: ReturnType<typeof createDataChunkWriter>,
  cols: unknown[][]
) => {
  const chunk = DuckDBDataChunk.create(types);
  writer(chunk, cols);
  return chunk;
};

describe("createDataChunkWriter", () => {
  it.skipIf(!nativeBindingsAvailable)("loads the node-api bindings", () => {
    expect(loadDuckChunkBindings()).not.toBeNull();
  });

  it("writes the same chunk as node-api setColumns", () => {
    const fast = writeWith(createDataChunkWriter(types), columns);
    const reference = writeWith(
      createDataChunkWriter(types, { bindings: null }),
      columns
    );

    expect(fast.rowCount).toBe(rowCount);
    expect(decodedColumns(fast)).toStrictEqual(decodedColumns(reference));
    // Sanity check of the reference itself
    expect(fast.getColumns()[5]!.slice(0, 3)).toStrictEqual([
      null,
      -2_112_000_000,
      -2_079_000_000,
    ]);
  });

  it("writes a chunk without nulls", () => {
    const noNulls = columnsByType.map(([, fn]) =>
      Array.from({ length: 10 }, (_, i) => fn(i + 1))
    );

    expect(
      decodedColumns(writeWith(createDataChunkWriter(types), noNulls))
    ).toStrictEqual(
      decodedColumns(
        writeWith(createDataChunkWriter(types, { bindings: null }), noNulls)
      )
    );
  });

  describe("VARCHAR fast strings", () => {
    const writeVarchar = (
      values: (string | null | undefined)[],
      options?: { fastStrings?: boolean; bindings?: null }
    ) => {
      const chunk = DuckDBDataChunk.create([VARCHAR]);
      createDataChunkWriter([VARCHAR], options)(chunk, [values]);
      return chunk.getColumns()[0];
    };

    const ean = (i: number) =>
      String(5_400_000_000_000 + i * 7919).padStart(13, "0");

    it.each([
      ["ean13 barcodes", Array.from({ length: 300 }, (_, i) => ean(i))],
      [
        "long strings with nulls",
        Array.from({ length: 300 }, (_, i) =>
          i % 7 === 0 ? null : `${i}-`.padEnd(13 + (i % 50), "y")
        ),
      ],
      [
        "inline, 12/13 bytes, long, accented, CJK and emoji",
        [
          "",
          "a",
          "123456789012",
          "1234567890123",
          "é",
          "123456é",
          "éééééé", // 12 bytes
          "ééééééa", // 13 bytes
          "ééééé1234567", // 17 bytes, 12 chars
          "ߟ޿", // U+07DF, U+07BF
          "ࠀ", // U+0800, 3 bytes
          "日", // 3 bytes, only in the heap
          "日本語日", // 12 bytes, only in the heap
          "日本語日本", // 15 bytes
          "😀",
          null,
          "x".repeat(100),
          "ab",
          undefined,
          "tab\0nul", // NUL inside an inline string
          "tab\0nul and more than 12 bytes",
        ],
      ],
      ["only one short non ASCII string", ["日"]],
      ["only nulls", [null, undefined]],
      ["one long string", ["x".repeat(30)]],
    ])("writes %s like the node-api column", (_name, values) => {
      // Lone surrogates excluded: native assignment replaces them with U+FFFD
      expect(writeVarchar(values)).toStrictEqual(
        writeVarchar(values, { bindings: null })
      );
    });

    it("writes a mixed chunk of 2048 rows like the node-api column", () => {
      const values = Array.from({ length: 2048 }, (_, i) => {
        switch (i % 6) {
          case 0: {
            return null;
          }
          case 1: {
            return `s${i % 100}`;
          }
          case 2: {
            return ean(i);
          }
          case 3: {
            return `é${i}日本${i}`;
          }
          case 4: {
            return `${i}-`.padEnd(13 + (i % 40), "z");
          }
          default: {
            return `日${i}`;
          }
        }
      });

      expect(writeVarchar(values)).toStrictEqual(
        writeVarchar(values, { bindings: null })
      );
    });

    it("writes lone surrogates, including split across strings, like fastStrings false", () => {
      // Concatenated, the halves would form a valid pair and shift the offsets
      const values = [
        `${"a".repeat(12)}\uD83D`,
        `\uDE00${"b".repeat(12)}`,
        ean(1),
        "\uD800",
        "a\uD800b",
      ];

      expect(writeVarchar(values)).toStrictEqual(
        writeVarchar(values, { fastStrings: false })
      );
    });

    it("writes the same VARCHAR column with fastStrings false", () => {
      const values = ["", "a", "é", "x".repeat(40), null, "ab", "日本", ean(3)];
      const reference = writeVarchar(values, { fastStrings: false });

      expect(reference).toStrictEqual(values);
      expect(writeVarchar(values)).toStrictEqual(reference);
    });

    it("writes the VARCHAR items of a LIST", () => {
      const lt = [LIST(VARCHAR)];
      const lists = [
        new DuckDBListValue([ean(1), "a", "日"]),
        null,
        new DuckDBListValue([]),
        new DuckDBListValue([ean(2), "x".repeat(20)]),
      ];
      const write = (options?: { bindings?: null }) => {
        const chunk = DuckDBDataChunk.create(lt);
        createDataChunkWriter(lt, options)(chunk, [lists]);
        return chunk.getColumns();
      };

      expect(write()).toStrictEqual(write({ bindings: null }));
    });
  });

  it("uses node-api for every column when bindings are not available", () => {
    const chunk = DuckDBDataChunk.create(types);
    const spy = vi.spyOn(chunk, "setColumnValues");
    createDataChunkWriter(types, { bindings: null })(chunk, columns);

    expect(spy).toHaveBeenCalledTimes(types.length);
  });

  describe("column name in errors", () => {
    const columnNames = ["id", "age", "big"];
    const writerTypes = [INTEGER, INTEGER, HUGEINT];

    it.skipIf(!nativeBindingsAvailable)(
      "prefixes the error of a natively written column",
      () => {
        const writer = createDataChunkWriter(writerTypes, { columnNames });

        expect(() =>
          writer(DuckDBDataChunk.create(writerTypes), [[1], [2 ** 31], [3n]])
        ).toThrow("Column 'age' - number out of int32 range");
      }
    );

    it("prefixes the error of a column written by node-api", () => {
      const writer = createDataChunkWriter(writerTypes, { columnNames });

      expect(() =>
        writer(DuckDBDataChunk.create(writerTypes), [[1], [2], ["abc"]])
      ).toThrow(/^Column 'big' - /);
    });

    it("prefixes the error when bindings are not available", () => {
      const writer = createDataChunkWriter(writerTypes, {
        bindings: null,
        columnNames,
      });

      expect(() =>
        writer(DuckDBDataChunk.create(writerTypes), [[1], ["abc"], [3n]])
      ).toThrow(/^Column 'age' - /);
    });

    it("uses the column index without names", () => {
      const writer = createDataChunkWriter(writerTypes, { bindings: null });

      expect(() =>
        writer(DuckDBDataChunk.create(writerTypes), [[1], ["abc"], [3n]])
      ).toThrow(/^Column #1 - /);
    });

    it.skipIf(!nativeBindingsAvailable)(
      "keeps the class of the original error",
      () => {
        const writer = createDataChunkWriter([INTEGER], {
          columnNames: ["age"],
        });

        expect(() =>
          writer(DuckDBDataChunk.create([INTEGER]), [[1.5]])
        ).toThrow(TypeError);
      }
    );
  });

  it.each<[string, DuckDBType, unknown, string]>([
    ["int32 overflow", INTEGER, 2_147_483_648, "number out of int32 range"],
    ["non integer", INTEGER, 1.5, "number is not an integer"],
    ["int8 overflow", TINYINT, 128, "number out of int8 range"],
    ["int64 overflow", BIGINT, 2n ** 63n, "bigint out of int64 range"],
    ["negative uint64", UBIGINT, -1n, "bigint out of uint64 range"],
    ["unknown enum", ENUM(["a"]), "z", "is not a member"],
    ["list item overflow", LIST(INTEGER), listValue([2 ** 31]), "out of int32"],
    ["not a list", LIST(INTEGER), 1, "A list value was expected"],
  ])("throws on %s", (_label, type, value, message) => {
    const writer = createDataChunkWriter([type]);

    expect(() => writer(DuckDBDataChunk.create([type]), [[value]])).toThrow(
      nativeBindingsAvailable ? message : undefined
    );
  });

  it.skipIf(!nativeBindingsAvailable)(
    "writes an inherited struct field name as a missing field",
    () => {
      // `__proto__` fields are checked with SQL in the struct e2e tests: the
      // node-api read back of a struct drops them
      const type = STRUCT({ constructor: VARCHAR, toString: VARCHAR });
      const chunk = DuckDBDataChunk.create([type]);
      createDataChunkWriter([type], { rawValues: true })(chunk, [
        [{}, { toString: "own" }],
      ]);

      expect(chunk.getColumns()).toStrictEqual([
        [
          structValue({ constructor: null, toString: null }),
          structValue({ constructor: null, toString: "own" }),
        ],
      ]);
    }
  );

  it("uses node-api for a struct with a field it doesn't write natively", () => {
    expect(
      getNativeWriterColumns([
        STRUCT({ a: INTEGER, t: TIME }),
        STRUCT({ a: INTEGER }),
      ])
    ).toStrictEqual([false, nativeBindingsAvailable]);
  });

  it("reports the columns written natively", () => {
    const flags = getNativeWriterColumns(types);

    expect(flags).toHaveLength(types.length);
    // TIME is written by node-api
    expect(flags.at(-1)).toBe(false);
    expect(flags.slice(0, -1).every(Boolean)).toBe(nativeBindingsAvailable);
    expect(
      getNativeWriterColumns(types, { bindings: null }).some(Boolean)
    ).toBe(false);
  });

  it("throws on column count or length mismatch", () => {
    const writer = createDataChunkWriter([INTEGER, INTEGER]);

    expect(() =>
      writer(DuckDBDataChunk.create([INTEGER, INTEGER]), [[1]])
    ).toThrow(
      nativeBindingsAvailable ? "Expected 2 columns, got 1" : undefined
    );
    expect(() =>
      writer(DuckDBDataChunk.create([INTEGER, INTEGER]), [[1], [1, 2]])
    ).toThrow(
      nativeBindingsAvailable
        ? "number of values must equal chunk row count"
        : undefined
    );
  });

  describe.skipIf(!nativeBindingsAvailable)("rawValues", () => {
    // Raw row values, each column mixing the fast path inputs and the ones
    // the writer leaves to the converter
    const rawColumnsByType: [DuckDBType, unknown[]][] = [
      [
        TIMESTAMP,
        [
          "2025-12-16T10:20:30.123Z",
          "2025-12-16 10:20:30",
          "2025-12-16T10:20:30.123456",
          "2025-12-16",
          new Date(Date.UTC(1969, 11, 31, 23, 59, 59, 999)),
          1_734_000_000_123,
          1_734_000_000_123n,
          // Beyond 2^53 microseconds, converted with BigInts
          "2400-01-01T00:00:00Z",
          "1600-01-01T00:00:00Z",
          // Not on the fast path (Date parsing rolls 24:00 to the next day)
          "2025-12-16T24:00:00",
          null,
          undefined,
        ],
      ],
      [
        TIMESTAMP_MS,
        [
          "2025-12-16T10:20:30.123Z",
          new Date(-1),
          -86_400_000,
          5n,
          "9999-12-31T23:59:59.999Z",
          null,
        ],
      ],
      [
        DATE,
        [
          "2025-12-16",
          "2025-12-16T23:59:59Z",
          new Date(Date.UTC(1950, 5, 1, 13)),
          "1969-12-31",
          // Slow path of toDate
          "0099-01-01",
          null,
        ],
      ],
      [
        BIGINT,
        [
          0,
          -1,
          Number.MAX_SAFE_INTEGER,
          Number.MIN_SAFE_INTEGER,
          -(2n ** 63n),
          2n ** 63n - 1n,
          "-42",
          2 ** 60,
          null,
        ],
      ],
      [UBIGINT, [0, 4_294_967_296, 2n ** 64n - 1n, "18", 2 ** 60, null]],
      [
        DECIMAL(18, 3),
        [1.5, -1.0005, 0, 123_456_789.123, 12n, 999_999_999_999_999.9, null],
      ],
      [DECIMAL(10, 2), [0.01, -99_999_999.99, 7, null]],
      [
        UUID,
        [
          "019d2155-d292-71fa-87d7-9d1f1ed83569",
          "019D2155-D292-71FA-87D7-9D1F1ED83569",
          "ffffffff-ffff-ffff-ffff-ffffffffffff",
          "00000000-0000-0000-0000-000000000000",
          "7fffffff-0000-0000-0000-000000000001",
          // Not dashed, and a bigint: converted by toUUID
          "019d2155d29271fa87d79d1f1ed83569",
          0x019d2155d29271fa87d79d1f1ed83569n,
          null,
        ],
      ],
      [ENUM(["a", "b", "c"]), ["a", "c", null, "b"]],
      [
        LIST(TIMESTAMP),
        [
          ["2025-12-16T10:20:30Z", null, new Date(0)],
          [],
          null,
          listValue(["2025-01-01"]),
        ],
      ],
      [LIST(UUID), [["019d2155-d292-71fa-87d7-9d1f1ed83569", null], null, []]],
      [LIST(LIST(BIGINT)), [[[1, 2n], null, []], null, [[-3]]]],
      [
        STRUCT({
          ts: TIMESTAMP,
          uid: UUID,
          price: DECIMAL(10, 2),
          tags: LIST(VARCHAR),
          geo: STRUCT({ lat: DOUBLE, lng: DOUBLE }),
        }),
        [
          {
            ts: "2025-12-16T10:20:30Z",
            uid: "019d2155-d292-71fa-87d7-9d1f1ed83569",
            price: 12.34,
            tags: ["a", null],
            geo: { lat: 50.5, lng: 4.25 },
          },
          // Missing and null fields, a null nested struct
          { ts: null, geo: null },
          {},
          null,
          undefined,
          // Extra keys are ignored
          { price: 1, extra: "ignored", geo: { lat: 1 } },
          structValue({
            ts: null,
            uid: null,
            price: null,
            tags: null,
            geo: structValue({ lat: 2, lng: 3 }),
          }),
        ],
      ],
      [
        HUGEINT,
        [
          0,
          -1,
          Number.MAX_SAFE_INTEGER,
          Number.MIN_SAFE_INTEGER,
          // Beyond the safe integers, converted with BigInts
          2 ** 60,
          2n ** 126n,
          -(2n ** 127n),
          "123456789012345678901234567890",
          null,
          undefined,
        ],
      ],
      [UHUGEINT, [0, 5, 2 ** 70, 2n ** 128n - 1n, "42", null]],
      [DECIMAL(4, 2), [12.34, -0.005, 99.99, -99.99, 5n, null]],
      [DECIMAL(9, 3), [123_456.789, -1.0005, 7, -999_999.999, null]],
      [
        DECIMAL(38, 10),
        [
          1.5,
          -2.25,
          // Scaled beyond the safe integers, converted with BigInts
          1e20,
          -123_456_789.123_456_7,
          123n,
          null,
        ],
      ],
      [
        VARIANT,
        [
          1,
          "a",
          true,
          2n ** 70n,
          1e300,
          variantValue(structValue({ k: 1 }), STRUCT({ k: INTEGER })),
          null,
        ],
      ],
      [
        STRUCT({ h: HUGEINT, v: VARIANT, d: DECIMAL(4, 1) }),
        [{ h: 1, v: "x", d: 1.5 }, { h: 2n ** 100n, v: 3 }, null, {}],
      ],
      [LIST(VARIANT), [[1, "a", null], [], null]],
      // Typed arrays, alone and in a DuckDBListValue
      [
        LIST(HUGEINT),
        [
          new BigInt64Array([1n, -2n]),
          new Int32Array([3]),
          listValue([4n, null]),
          new BigInt64Array(0),
          null,
        ],
      ],
      [
        STRUCT({ e: LIST(FLOAT) }),
        [
          { e: new Float32Array([1, 2.5]) },
          structValue({ e: listValue([3]) }),
          { e: [4] },
        ],
      ],
      [
        LIST(STRUCT({ sku: VARCHAR, at: TIMESTAMP_MS })),
        [
          [
            { sku: "a", at: new Date(0) },
            null,
            { sku: "b", at: "2025-01-01T00:00:00Z" },
          ],
          [],
          null,
        ],
      ],
    ];

    it.each(rawColumnsByType)(
      "writes raw %s values like the converter and node-api",
      (type, values) => {
        const [converter] = Object.values(
          createDuckColumnConverters({ c: type })
        ) as ((v: unknown) => unknown)[];
        const converted = values.map((v) =>
          converter === undefined ? v : converter(v)
        );
        const raw = DuckDBDataChunk.create([type]);
        createDataChunkWriter([type], { rawValues: true })(raw, [values]);
        const reference = DuckDBDataChunk.create([type]);
        createDataChunkWriter([type], { bindings: null })(reference, [
          converted,
        ]);

        // As plain data: node-api returns the struct values set in the
        // reference chunk as is, their entries have a null prototype
        expect(asPlainData(decodedColumns(raw))).toStrictEqual(
          asPlainData(decodedColumns(reference))
        );
      }
    );

    // A width and scale of every storage size
    const decimalTypes: [number, number][] = [
      [4, 1],
      [9, 3],
      [18, 3],
      [38, 10],
    ];

    it.each(decimalTypes)(
      "writes a DuckDBDecimalValue of the scale of DECIMAL(%i,%i)",
      (width, scale) => {
        const type = DECIMAL(width, scale);
        const chunk = DuckDBDataChunk.create([type]);
        // A different width is fine when the value fits
        createDataChunkWriter([type], { rawValues: true })(chunk, [
          [
            new DuckDBDecimalValue(-123n, width, scale),
            new DuckDBDecimalValue(123n, 38, scale),
          ],
        ]);

        expect(decodedColumns(chunk)).toStrictEqual([
          [
            new DuckDBDecimalValue(-123n, width, scale),
            new DuckDBDecimalValue(123n, width, scale),
          ],
        ]);
      }
    );

    it.each(decimalTypes)(
      "rejects a DuckDBDecimalValue that doesn't match DECIMAL(%i,%i)",
      (width, scale) => {
        const type = DECIMAL(width, scale);
        const write = (value: DuckDBDecimalValue) => () => {
          createDataChunkWriter([type], { rawValues: true })(
            DuckDBDataChunk.create([type]),
            [[value]]
          );
        };

        // Same digits at another scale: 10x the value once stored
        expect(write(new DuckDBDecimalValue(12n, width, scale + 1))).toThrow(
          TypeError
        );
        expect(write(new DuckDBDecimalValue(12n, width, scale + 1))).toThrow(
          /scale/
        );
        expect(
          write(new DuckDBDecimalValue(10n ** BigInt(width), 38, scale))
        ).toThrow(/does not fit/);
      }
    );

    // The BigInt errors thrown by the converters differ between engines (V8,
    // JavaScriptCore), the messages are matched loosely
    it.each<[string, DuckDBType, unknown, RegExp]>([
      ["an invalid timestamp", TIMESTAMP, "not a date", /toTimestamp/],
      ["an invalid Date", TIMESTAMP, new Date(Number.NaN), /NaN|integer/i],
      ["a fractional number", TIMESTAMP_MS, 1.5, /integer/i],
      ["an invalid date", DATE, "nope", /toDate/],
      [
        "an invalid uuid",
        UUID,
        "019d2155-d292-71fa-87d7-9d1f1ed8356g",
        /Cannot convert|Failed to parse/,
      ],
      ["a negative ubigint", UBIGINT, -1, /out of uint64 range/],
      ["a bigint overflow", BIGINT, 2n ** 63n, /out of int64 range/],
      ["a decimal overflow", DECIMAL(10, 2), 1e9, /does not fit/],
      ["a small decimal overflow", DECIMAL(4, 2), 100, /does not fit/],
      ["a decimal128 overflow", DECIMAL(38, 0), 1e38, /does not fit/],
      ["a fractional hugeint", HUGEINT, 1.5, /integer/i],
      ["a hugeint overflow", HUGEINT, 2n ** 127n, /out of int128 range/],
      ["a negative uhugeint", UHUGEINT, -1, /out of uint128 range/],
      ["an object as a variant", VARIANT, { a: 1 }, /toVariant/],
      ["a non string enum", ENUM(["a"]), 1, /toStringEnum/],
      ["not a list", LIST(INTEGER), "a", /A list value was expected/],
      ["not a struct", STRUCT({ a: INTEGER }), "a", /createStructConverter/],
      [
        "an array as a struct",
        STRUCT({ a: INTEGER }),
        [1],
        /createStructConverter/,
      ],
      [
        "an invalid struct field",
        STRUCT({ a: INTEGER }),
        { a: 2 ** 31 },
        /out of int32 range/,
      ],
    ])("throws on %s like the converter", (_label, type, value, message) => {
      const writer = createDataChunkWriter([type], {
        rawValues: true,
        columnNames: ["c"],
      });
      const write = () => writer(DuckDBDataChunk.create([type]), [[value]]);

      expect(write).toThrow(/^Column 'c' - /);
      expect(write).toThrow(message);
    });
  });
});

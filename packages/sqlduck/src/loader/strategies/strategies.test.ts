import type { DuckDBConnection, DuckDBValue } from "@duckdb/node-api";
import {
  DATE,
  DECIMAL,
  INTEGER,
  LIST,
  TIMESTAMP,
  TIMESTAMP_MS,
  UUID,
  VARCHAR,
  listValue,
  structValue,
} from "@duckdb/node-api";
import { describe, expect, vi } from "vitest";
import * as z from "zod";

import { createDuckTest } from "#tests/utils/duck-test.ts";
import { loadStrategies } from "#tests/utils/load-strategies.ts";

import { DuckValueConverter } from "../../converter/duck-value-converter.ts";
import { sqlduckDefaultLogtapeLogger } from "../../logger/sqlduck-default-logtape-logger.ts";
import { Table } from "../../objects/table.ts";
import { zodCodecs } from "../../utils/zod-codecs.ts";
import type { InferZodRelaxedDataSchema } from "../../validation/zod/index.ts";
import { DuckTableLoader } from "../duck-table-loader.ts";
import { NativeChunkAppenderStrategy } from "./native-chunk-appender/native-chunk-appender-strategy.ts";
import { PreparedInsertStrategy } from "./prepared-insert/prepared-insert-strategy.ts";
import { RowAppenderStrategy } from "./row-appender/row-appender-strategy.ts";

const it = createDuckTest({ threads: 1 });

const typesSchema = z.strictObject({
  id: z.int32().meta({ primaryKey: true }),
  name: z.string().nullable(),
  big: zodCodecs.bigintToString,
  uid: z.nullable(z.uuid()),
  tags: z.array(z.string()).nullable(),
  price: z.number().meta({ duckdbType: "DECIMAL(10,2)" }),
  ts: z.nullable(z.string().meta({ duckdbType: "TIMESTAMP" })),
  status: z.enum(["draft", "published"]),
});

type TypesRow = InferZodRelaxedDataSchema<typeof typesSchema>;

const typesRows: TypesRow[] = [
  {
    id: 1,
    name: "a",
    big: 9_223_372_036_854_775_807n,
    uid: "019d2155-d292-71fa-87d7-9d1f1ed83569",
    tags: ["x", "y"],
    price: 1.23,
    ts: "2025-01-02T03:04:05.678Z",
    status: "draft",
  },
  {
    id: 2,
    name: null,
    big: -1n,
    uid: null,
    tags: null,
    price: -99_999_999.99,
    ts: null,
    status: "published",
  },
  {
    id: 3,
    name: "c",
    big: 0n,
    uid: "ffffffff-ffff-ffff-ffff-ffffffffffff",
    tags: [],
    price: 0,
    ts: null,
    status: "draft",
  },
];

const selectAsText = async (conn: DuckDBConnection, table: string) => {
  const reader = await conn.runAndReadAll(
    `SELECT id, name, big::VARCHAR AS big, uid::VARCHAR AS uid,
            tags::VARCHAR AS tags, price::VARCHAR AS price,
            ts::VARCHAR AS ts, status::VARCHAR AS status
     FROM ${table} ORDER BY id`
  );
  return reader.getRowObjectsJson();
};

describe.each(loadStrategies)("%s", (name, createStrategy) => {
  const tableName = `test_strategy_${name.toLowerCase()}`;

  it("should load all supported types", async ({ conn }) => {
    const result = await new DuckTableLoader({
      conn,
      strategy: createStrategy(2),
    }).load({
      table: new Table(tableName),
      schema: typesSchema,
      rows: typesRows,
      mode: "createOrReplace",
    });

    expect(result.totalRows).toBe(3);
    await expect(selectAsText(conn, tableName)).resolves.toStrictEqual([
      {
        id: 1,
        name: "a",
        big: "9223372036854775807",
        uid: "019d2155-d292-71fa-87d7-9d1f1ed83569",
        tags: "[x, y]",
        price: "1.23",
        ts: "2025-01-02 03:04:05.678",
        status: "draft",
      },
      {
        id: 2,
        name: null,
        big: "-1",
        uid: null,
        tags: null,
        price: "-99999999.99",
        ts: null,
        status: "published",
      },
      {
        id: 3,
        name: "c",
        big: "0",
        uid: "ffffffff-ffff-ffff-ffff-ffffffffffff",
        tags: "[]",
        price: "0.00",
        ts: null,
        status: "draft",
      },
    ]);
  });

  it("should reject a value that is not a member of the enum", async ({
    conn,
  }) => {
    const rows = structuredClone(typesRows);
    // @ts-expect-error invalid on purpose
    rows[2].status = "deleted";

    await expect(
      new DuckTableLoader({ conn, strategy: createStrategy(2) }).load({
        table: new Table(`${tableName}_enum`),
        schema: typesSchema,
        rows,
        mode: "createOrReplace",
      })
    ).rejects.toThrow(/'deleted'/);
  });

  it("should keep the values of Dates and arrays reused between rows", async ({
    conn,
  }) => {
    const schema = z.strictObject({
      id: z.int32(),
      seen_at: zodCodecs.dateToString,
      day: z.iso.date(),
      bigs: z.array(zodCodecs.bigintToString),
      days: z.array(z.iso.date()),
      place: z.strictObject({
        name: z.string(),
        tags: z.array(z.string()),
        inner: z.strictObject({ n: z.int32() }),
      }),
    });
    // One Date, array and object of each kind, changed before each row
    const at = new Date(0);
    const day = new Date(0);
    const bigs: bigint[] = [];
    const days = [new Date(0)];
    const place = { name: "", tags: [""], inner: { n: 0 } };
    function* rows() {
      for (let id = 0; id < 3; id++) {
        at.setTime(id * 1000);
        day.setTime(Date.UTC(2025, 0, 1 + id));
        bigs.length = 0;
        bigs.push(BigInt(id));
        days[0]?.setTime(Date.UTC(2026, 0, 1 + id));
        place.name = `p${id}`;
        place.tags[0] = `t${id}`;
        place.inner.n = id;
        yield { id, seen_at: at, day, bigs, days, place };
      }
    }
    const table = `${tableName}_reused`;
    await new DuckTableLoader({ conn, strategy: createStrategy() }).load({
      table: new Table(table),
      schema,
      rows: rows(),
      mode: "createOrReplace",
    });
    const reader = await conn.runAndReadAll(
      `SELECT id, seen_at::VARCHAR AS at, day::VARCHAR AS day,
              bigs::VARCHAR AS bigs, days::VARCHAR AS days,
              place::VARCHAR AS place
       FROM ${table} ORDER BY id`
    );

    expect(reader.getRowObjectsJson()).toStrictEqual(
      [0, 1, 2].map((id) => {
        return {
          id,
          at: `1970-01-01 00:00:0${id}`,
          day: `2025-01-0${id + 1}`,
          bigs: `[${id}]`,
          days: `[2026-01-0${id + 1}]`,
          place: `{'name': p${id}, 'tags': [t${id}], 'inner': {'n': ${id}}}`,
        };
      })
    );
  });

  it("should keep the items of DuckDBListValues and typed arrays reused between rows", async ({
    conn,
  }) => {
    const schema = z.strictObject({
      id: z.int32(),
      names: z.array(z.string()),
      huges: z.array(zodCodecs.bigintToString.meta({ duckdbType: "HUGEINT" })),
      typed: z.array(zodCodecs.bigintToString.meta({ duckdbType: "HUGEINT" })),
    });
    const names = listValue([""]);
    const huges = listValue([0n]);
    const typed = new BigInt64Array(1);
    function* rows() {
      for (let id = 0; id < 3; id++) {
        (names.items as unknown[])[0] = `n${id}`;
        (huges.items as unknown[])[0] = BigInt(id);
        typed[0] = BigInt(id);
        // These lists are accepted at runtime, not by the row type
        yield { id, names, huges, typed } as unknown as z.infer<typeof schema>;
      }
    }
    const table = `${tableName}_reused_lists`;
    await new DuckTableLoader({ conn, strategy: createStrategy() }).load({
      table: new Table(table),
      schema,
      rows: rows(),
      mode: "createOrReplace",
    });
    const reader = await conn.runAndReadAll(
      `SELECT names::VARCHAR AS names, huges::VARCHAR AS huges,
              typed::VARCHAR AS typed
       FROM ${table} ORDER BY id`
    );

    expect(reader.getRowObjectsJson()).toStrictEqual(
      [0, 1, 2].map((id) => {
        return {
          names: `[n${id}]`,
          huges: `[${id}]`,
          typed: `[${id}]`,
        };
      })
    );
  });

  it("should keep the values of Buffers and DuckDBStructValues reused between rows", async ({
    conn,
  }) => {
    const schema = z.strictObject({
      id: z.int32(),
      bytes: z.array(z.int32()),
      place: z.strictObject({
        name: z.string(),
        tags: z.array(z.string()),
        inner: z.strictObject({ n: z.int32() }),
      }),
    });
    // The slice of a Buffer shares its memory, unlike the other typed arrays
    const bytes = Buffer.alloc(1);
    const tags = listValue([""]);
    const inner = structValue({ n: 0 });
    const place = structValue({ name: "", tags, inner });
    function* rows() {
      for (let id = 0; id < 3; id++) {
        bytes[0] = id;
        (place.entries as Record<string, unknown>).name = `p${id}`;
        (tags.items as unknown[])[0] = `t${id}`;
        (inner.entries as Record<string, unknown>).n = id;
        // These values are accepted at runtime, not by the row type
        yield { id, bytes, place } as unknown as z.infer<typeof schema>;
      }
    }
    const table = `${tableName}_reused_values`;
    await new DuckTableLoader({ conn, strategy: createStrategy() }).load({
      table: new Table(table),
      schema,
      rows: rows(),
      mode: "createOrReplace",
    });
    const reader = await conn.runAndReadAll(
      `SELECT bytes::VARCHAR AS bytes, place::VARCHAR AS place
       FROM ${table} ORDER BY id`
    );

    expect(reader.getRowObjectsJson()).toStrictEqual(
      [0, 1, 2].map((id) => {
        return {
          bytes: `[${id}]`,
          place: `{'name': p${id}, 'tags': [t${id}], 'inner': {'n': ${id}}}`,
        };
      })
    );
  });

  it.for([
    [4, 2],
    [9, 3],
    [18, 3],
    [38, 10],
  ] as const)(
    "should check the width of a bigint given for a DECIMAL(%i,%i)",
    async ([width, scale], { conn }) => {
      const table = `${tableName}_bigint_decimal_${width}`;
      const load = async (value: bigint) =>
        await new DuckTableLoader({ conn, strategy: createStrategy() }).load({
          table: new Table(table),
          schema: z.strictObject({
            d: z.number().meta({ duckdbType: `DECIMAL(${width},${scale})` }),
          }),
          // A bigint, the scaled value, is accepted at runtime only
          rows: [{ d: value }] as never,
          mode: "createOrReplace",
        });
      const limit = 10n ** BigInt(width);

      await expect(load(limit)).rejects.toThrow(/does not fit/);
      await expect(load(-limit)).rejects.toThrow(/does not fit/);

      await load(1n - limit);
      const reader = await conn.runAndReadAll(
        `SELECT d::VARCHAR AS d FROM ${table}`
      );

      const nines = "9".repeat(width);

      expect(reader.getRowObjectsJson()).toStrictEqual([
        { d: `-${nines.slice(0, -scale)}.${nines.slice(-scale)}` },
      ]);
    }
  );

  it("should load decimals of every storage width, hugeints and variants", async ({
    conn,
  }) => {
    const table = `${tableName}_wide_types`;
    await new DuckTableLoader({ conn, strategy: createStrategy() }).load({
      table: new Table(table),
      schema: z.strictObject({
        id: z.int32(),
        d4: z.nullable(z.number().meta({ duckdbType: "DECIMAL(4,2)" })),
        d9: z.number().meta({ duckdbType: "DECIMAL(9,3)" }),
        d38: z.number().meta({ duckdbType: "DECIMAL(38,10)" }),
        huge: zodCodecs.bigintToString.meta({ duckdbType: "HUGEINT" }),
        v: z.nullable(zodCodecs.variant),
        nested: z.strictObject({
          v: zodCodecs.variant,
          d: z.number().meta({ duckdbType: "DECIMAL(4,1)" }),
        }),
        vs: z.array(zodCodecs.variant),
      }),
      rows: [
        {
          id: 1,
          d4: 12.34,
          d9: -123_456.789,
          d38: 1234.5,
          huge: 2n ** 100n,
          v: 42,
          nested: { v: "x", d: 1.5 },
          vs: [1, "a", true],
        },
        {
          id: 2,
          d4: null,
          d9: 0.001,
          d38: -1.25,
          huge: -1n,
          v: null,
          nested: { v: 2n ** 70n, d: -0.5 },
          vs: [],
        },
      ],
      mode: "createOrReplace",
    });
    const reader = await conn.runAndReadAll(
      `SELECT d4::VARCHAR AS d4, d9::VARCHAR AS d9, d38::VARCHAR AS d38,
              huge::VARCHAR AS huge, v::VARCHAR AS v,
              nested::VARCHAR AS nested, vs::VARCHAR AS vs
       FROM ${table} ORDER BY id`
    );

    expect(reader.getRowObjectsJson()).toStrictEqual([
      {
        d4: "12.34",
        d9: "-123456.789",
        d38: "1234.5000000000",
        huge: "1267650600228229401496703205376",
        v: "42",
        nested: "{'v': x, 'd': 1.5}",
        vs: "[1, a, true]",
      },
      {
        d4: null,
        d9: "0.001",
        d38: "-1.2500000000",
        huge: "-1",
        v: null,
        nested: "{'v': 1180591620717411303424, 'd': -0.5}",
        vs: "[]",
      },
    ]);
  });

  it("should load columns named like Object.prototype members", async ({
    conn,
  }) => {
    const table = `${tableName}_proto_names`;
    await new DuckTableLoader({ conn, strategy: createStrategy() }).load({
      table: new Table(table),
      schema: z.strictObject({
        toString: zodCodecs.bigintToString,
        constructor: z.string(),
        valueOf: z.string().meta({ duckdbType: "TIMESTAMP" }),
      }),
      rows: [
        {
          toString: 42n,
          constructor: "c",
          valueOf: "2025-01-02T03:04:05Z",
        },
      ],
      mode: "createOrReplace",
    });
    const reader = await conn.runAndReadAll(
      `SELECT "toString"::VARCHAR AS a, "constructor" AS b,
              "valueOf"::VARCHAR AS c FROM ${table}`
    );

    expect(reader.getRowObjectsJson()).toStrictEqual([
      { a: "42", b: "c", c: "2025-01-02 03:04:05" },
    ]);
  });
});

describe("NativeChunkAppenderStrategy", () => {
  it("should write the converted DuckDB values of a direct session", async ({
    conn,
  }) => {
    const columnTypes = [
      DATE,
      TIMESTAMP,
      TIMESTAMP_MS,
      DECIMAL(10, 2),
      UUID,
      LIST(TIMESTAMP),
    ];
    const columnNames = ["d", "ts", "ts_ms", "price", "uid", "list"];
    await conn.run(
      `CREATE OR REPLACE TABLE test_native_session (d DATE, ts TIMESTAMP,
        ts_ms TIMESTAMP_MS, price DECIMAL(10,2), uid UUID, list TIMESTAMP[])`
    );
    const session = await new NativeChunkAppenderStrategy().open({
      conn,
      table: new Table("test_native_session"),
      columnNames,
      columnTypes,
      logger: sqlduckDefaultLogtapeLogger,
    });
    // What DuckValueConverter produces, the session contract of a strategy
    const converter = new DuckValueConverter();
    const ts = converter.toTimestamp("2025-01-02T03:04:05.678Z");
    await session.appendChunk([
      [converter.toDate("2025-01-02")],
      [ts],
      [converter.toTimestampMs("2025-01-02T03:04:05.678Z")],
      [converter.createDecimalConverter(10, 2)(12.34)],
      [converter.toUUID("019d2155-d292-71fa-87d7-9d1f1ed83569")],
      [listValue([ts])],
    ] as DuckDBValue[][]);
    await session.complete();
    const reader = await conn.runAndReadAll(
      `SELECT d::VARCHAR AS d, ts::VARCHAR AS ts, ts_ms::VARCHAR AS ts_ms,
              price::VARCHAR AS price, uid::VARCHAR AS uid,
              list::VARCHAR AS list FROM test_native_session`
    );

    expect(reader.getRowObjectsJson()).toStrictEqual([
      {
        d: "2025-01-02",
        ts: "2025-01-02 03:04:05.678",
        ts_ms: "2025-01-02 03:04:05.678",
        price: "12.34",
        uid: "019d2155-d292-71fa-87d7-9d1f1ed83569",
        list: "['2025-01-02 03:04:05.678']",
      },
    ]);
  });
});

describe("RowAppenderStrategy", () => {
  it("should report the row index and column of a failing value", async ({
    conn,
  }) => {
    const rows = structuredClone(typesRows);
    // @ts-expect-error invalid on purpose
    rows[2].status = "deleted";

    await expect(
      new DuckTableLoader({
        conn,
        strategy: new RowAppenderStrategy({ chunkSize: 2 }),
      }).load({
        table: new Table("test_row_appender_error"),
        schema: typesSchema,
        rows,
        mode: "createOrReplace",
      })
    ).rejects.toThrow(
      "Failed to load data into table 'test_row_appender_error' - Row 2, column 'status' - "
    );
  });

  it("should keep only the rows flushed before a failing value", async ({
    conn,
  }) => {
    const rows = structuredClone(typesRows);
    // @ts-expect-error invalid on purpose
    rows[2].status = "deleted";
    const table = new Table("test_row_appender_flushed");

    await expect(
      new DuckTableLoader({
        conn,
        // flush every 2 rows
        strategy: new RowAppenderStrategy({ chunkSize: 2, flushEveryRows: 2 }),
      }).load({
        table,
        schema: typesSchema,
        rows,
        mode: "createOrReplace",
      })
    ).rejects.toThrow("Row 2, column 'status'");

    const reader = await conn.runAndReadAll(
      `SELECT id FROM ${table.getFullName()} ORDER BY id`
    );

    expect(reader.getRowObjectsJson()).toStrictEqual([{ id: 1 }, { id: 2 }]);
  });

  it("should reject an invalid chunkSize", () => {
    expect(() => new RowAppenderStrategy({ chunkSize: 0 })).toThrow(
      "chunkSize must be an integer between 1 and 2048, got 0"
    );
  });
});

describe("PreparedInsertStrategy", () => {
  const schema = z.object({
    id: z.int32().meta({ primaryKey: true }),
    name: z.string(),
  });
  const table = new Table("test_prepared_conflicts");

  const loadInto = (
    conn: DuckDBConnection,
    strategy: PreparedInsertStrategy,
    rows: { id: number; name: string }[]
  ) =>
    new DuckTableLoader({ conn, strategy }).load({
      table,
      schema,
      rows,
      mode: "createIfNotExists",
    });

  const selectAll = async (conn: DuckDBConnection) => {
    const reader = await conn.runAndReadAll(
      `SELECT id, name FROM ${table.getFullName()} ORDER BY id`
    );
    return reader.getRowObjectsJson();
  };

  it("should fail on a primary key conflict by default", async ({ conn }) => {
    await conn.run(`DROP TABLE IF EXISTS ${table.getFullName()}`);
    await loadInto(conn, new PreparedInsertStrategy(), [{ id: 1, name: "a" }]);

    await expect(
      loadInto(conn, new PreparedInsertStrategy(), [{ id: 1, name: "b" }])
    ).rejects.toThrow(/Constraint Error/i);
  });

  it("should keep existing rows with onConflict 'ignore'", async ({ conn }) => {
    await conn.run(`DROP TABLE IF EXISTS ${table.getFullName()}`);
    await loadInto(conn, new PreparedInsertStrategy(), [{ id: 1, name: "a" }]);
    await loadInto(conn, new PreparedInsertStrategy({ onConflict: "ignore" }), [
      { id: 1, name: "b" },
      { id: 2, name: "c" },
    ]);

    await expect(selectAll(conn)).resolves.toStrictEqual([
      { id: 1, name: "a" },
      { id: 2, name: "c" },
    ]);
  });

  it("should upsert rows with onConflict 'replace'", async ({ conn }) => {
    await conn.run(`DROP TABLE IF EXISTS ${table.getFullName()}`);
    await loadInto(conn, new PreparedInsertStrategy(), [{ id: 1, name: "a" }]);
    await loadInto(
      conn,
      new PreparedInsertStrategy({ onConflict: "replace" }),
      [
        { id: 1, name: "b" },
        { id: 2, name: "c" },
      ]
    );

    await expect(selectAll(conn)).resolves.toStrictEqual([
      { id: 1, name: "b" },
      { id: 2, name: "c" },
    ]);
  });

  it("should quote the database, schema and table names", async ({ conn }) => {
    await conn.run(`ATTACH IF NOT EXISTS ':memory:' AS "my-data"`);
    await conn.run(
      `CREATE OR REPLACE TABLE "my-data".main."order" (id INTEGER PRIMARY KEY, name VARCHAR NOT NULL)`
    );
    const result = await new DuckTableLoader({
      conn,
      strategy: new PreparedInsertStrategy(),
    }).load({
      table: new Table({ name: "order", schema: "main", database: "my-data" }),
      schema,
      rows: [{ id: 1, name: "a" }],
      mode: "append",
    });

    expect(result.totalRows).toBe(1);
  });

  it("should use one prepared statement, whatever the chunk sizes", async ({
    conn,
  }) => {
    let prepared = 0;
    let destroyed = 0;
    const prepare = conn.prepare.bind(conn);
    const spy = vi.spyOn(conn, "prepare").mockImplementation(async (sql) => {
      const statement = await prepare(sql);
      prepared += 1;
      const destroySync = statement.destroySync.bind(statement);
      statement.destroySync = () => {
        destroyed += 1;
        destroySync();
      };
      return statement;
    });
    try {
      const strategy = new PreparedInsertStrategy({ chunkSize: 4 });
      const session = await strategy.open({
        conn,
        table: new Table("test_prepared_sizes"),
        columnNames: ["id", "name"],
        columnTypes: [INTEGER, VARCHAR],
        logger: sqlduckDefaultLogtapeLogger,
      });
      await conn.run(
        "CREATE OR REPLACE TABLE test_prepared_sizes (id INTEGER, name VARCHAR)"
      );
      // Full chunks, partial chunks of any size and an empty one
      let id = 0;
      for (const size of [4, 1, 4, 0, 2, 3, 4, 1]) {
        const ids = Array.from({ length: size }, () => id++);
        await session.appendChunk([ids, ids.map(String)]);
      }
      await session.complete();

      expect(prepared).toBe(1);
      expect(destroyed).toBe(1);

      const reader = await conn.runAndReadAll(
        "SELECT count(*)::INTEGER AS count FROM test_prepared_sizes"
      );

      expect(reader.getRowObjects()).toStrictEqual([{ count: id }]);
    } finally {
      spy.mockRestore();
    }
  });

  it("should not prepare a statement when there is no row", async ({
    conn,
  }) => {
    const spy = vi.spyOn(conn, "prepare");
    try {
      const session = await new PreparedInsertStrategy().open({
        conn,
        table: new Table("test_prepared_no_rows"),
        columnNames: ["id"],
        columnTypes: [INTEGER],
        logger: sqlduckDefaultLogtapeLogger,
      });
      await session.appendChunk([[]]);
      await session.complete();

      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  // DuckDB doesn't let a row of a statement replace an earlier row of the
  // same statement: 'replace' only overwrites rows inserted before the chunk
  for (const onConflict of ["replace", "ignore"] as const) {
    it(`should keep the first of the rows sharing a key within a chunk with onConflict '${onConflict}'`, async ({
      conn,
    }) => {
      await conn.run(`DROP TABLE IF EXISTS ${table.getFullName()}`);
      await loadInto(conn, new PreparedInsertStrategy({ onConflict }), [
        { id: 1, name: "first" },
        { id: 1, name: "middle" },
        { id: 1, name: "last" },
      ]);

      await expect(selectAll(conn)).resolves.toStrictEqual([
        { id: 1, name: "first" },
      ]);
    });
  }

  it("should load enum members containing quotes", async ({ conn }) => {
    const enumTable = new Table("test_prepared_enum_quotes");
    await new DuckTableLoader({
      conn,
      strategy: new PreparedInsertStrategy(),
    }).load({
      table: enumTable,
      schema: z.strictObject({
        status: z.enum(["it's", 'say "hi"']),
        tags: z.array(z.enum(["a'b", "c"])),
      }),
      rows: [{ status: "it's", tags: ["a'b", "c"] }],
      mode: "createOrReplace",
    });
    const reader = await conn.runAndReadAll(
      `SELECT status::VARCHAR AS status, tags FROM ${enumTable.getFullName()}`
    );

    expect(reader.getRowObjectsJson()).toStrictEqual([
      { status: "it's", tags: ["a'b", "c"] },
    ]);
  });

  it("should reject an invalid chunkSize", () => {
    expect(() => new PreparedInsertStrategy({ chunkSize: 2049 })).toThrow(
      "chunkSize must be an integer between 1 and 2048, got 2049"
    );
  });
});

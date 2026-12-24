import { describe, expect, it } from "vitest";

import {
  createDriverColumnModel,
  type DriverColumns,
} from "./create-driver-column-model";

/** The type of one column, with its value in the first row. */
const getColumn = (
  database: DriverColumns["database"],
  column: Record<string, unknown>,
  value?: unknown
) => {
  const named =
    database === "mssql"
      ? { colName: "a", ...column }
      : { name: "a", ...column };
  const model = createDriverColumnModel({
    source: { database, columns: [named] } as unknown as DriverColumns,
    rows: value === undefined ? [] : [{ a: value }],
  });
  return model?.getColumn("a");
};

const string = { kind: "string" };
const date = new Date(0);

describe("createDriverColumnModel", () => {
  describe("postgres", () => {
    it.for([
      ["int8", 20, -1, "1", { kind: "bigint" }],
      ["int4", 23, -1, 1, { kind: "number", integer: true }],
      ["float8", 701, -1, 1.5, { kind: "number" }],
      ["bool", 16, -1, true, { kind: "boolean" }],
      ["text", 25, -1, "a", string],
      ["varchar", 1043, -1, "a", string],
      ["varchar(20)", 1043, 24, "a", { kind: "string", maxLength: 20 }],
      ["bpchar(3)", 1042, 7, "a", { kind: "string", maxLength: 3 }],
      ["numeric", 1700, -1, "1.5", { kind: "decimal" }],
      [
        "numeric(10,2)",
        1700,
        655_366,
        "1.50",
        { kind: "decimal", precision: 10, scale: 2 },
      ],
      [
        "numeric(5,-2)",
        1700,
        329_730,
        "100",
        { kind: "decimal", precision: 5, scale: -2 },
      ],
      ["uuid", 2950, -1, "a", { kind: "uuid" }],
      ["date", 1082, -1, date, { kind: "date", as: "date" }],
      ["time", 1083, -1, "10:11:00", { kind: "time" }],
      ["timestamp", 1114, 3, date, { kind: "datetime", as: "date" }],
      [
        "timestamptz",
        1184,
        3,
        date,
        { kind: "datetime", timezone: true, as: "date" },
      ],
      ["bytea", 17, -1, Buffer.from("a"), { kind: "binary", as: "bytes" }],
      ["jsonb", 3802, -1, { a: 1 }, { kind: "json", as: "object" }],
      ["interval", 1186, -1, { days: 1 }, { kind: "interval" }],
      [
        "int4[]",
        1007,
        -1,
        [null, 1],
        { kind: "array", item: { kind: "number", integer: true } },
      ],
      [
        "numeric(5,1)[]",
        1231,
        327_685,
        [1.5],
        {
          kind: "array",
          item: { kind: "decimal", precision: 5, scale: 1, as: "number" },
        },
      ],
      // ie: an enum, only its oid is known
      ["unknown", 16_407, -1, "a", { kind: "unknown" }],
    ] as const)(
      "should describe a %s, with or without a row",
      ([sqlType, dataTypeID, dataTypeModifier, value, type]) => {
        const column = { dataTypeID, dataTypeModifier };
        const expected = {
          id: "a",
          type,
          source: { sqlType, typeId: dataTypeID },
        };

        expect(getColumn("postgres", column, value)).toStrictEqual(expected);
        expect(getColumn("postgres", column)).toStrictEqual(expected);
      }
    );

    it("should describe an interval delivered as a text (ie: Bun.sql)", () => {
      expect(
        getColumn("postgres", { dataTypeID: 1186 }, "1 day")
      ).toStrictEqual({
        id: "a",
        type: { kind: "string" },
        source: { sqlType: "interval", typeId: 1186 },
      });
    });
  });

  describe("mysql", () => {
    it.for([
      ["bigint", { columnType: 8 }, 1, { kind: "bigint", as: "number" }],
      ["tinyint", { columnType: 1 }, 1, { kind: "number", integer: true }],
      ["double", { columnType: 5 }, 1.5, { kind: "number" }],
      [
        "decimal(10,2)",
        { columnType: 246, columnLength: 12, decimals: 2, flags: 1 },
        "1.50",
        { kind: "decimal", precision: 10, scale: 2 },
      ],
      [
        "decimal(10,2)",
        { columnType: 246, columnLength: 11, decimals: 2, flags: 33 },
        "1.50",
        { kind: "decimal", precision: 10, scale: 2 },
      ],
      [
        "decimal(8,0)",
        { columnType: 246, columnLength: 9, decimals: 0, flags: 0 },
        "1",
        { kind: "decimal", precision: 8, scale: 0 },
      ],
      ["varchar", { columnType: 253, characterSet: 224 }, "a", string],
      [
        "varbinary",
        { columnType: 253, characterSet: 63 },
        Buffer.from("a"),
        { kind: "binary", as: "bytes" },
      ],
      ["date", { columnType: 10 }, date, { kind: "date", as: "date" }],
      ["datetime", { columnType: 12 }, date, { kind: "datetime", as: "date" }],
      ["time", { columnType: 11 }, "10:11:00", { kind: "time" }],
      ["json", { columnType: 245 }, { a: 1 }, { kind: "json", as: "object" }],
      [
        "json",
        { columnType: 252, extendedFormat: "json" },
        { a: 1 },
        { kind: "json", as: "object" },
      ],
      [
        "uuid",
        { columnType: 254, extendedTypeName: "uuid" },
        "a",
        { kind: "uuid" },
      ],
      ["inet6", { columnType: 254, extendedTypeName: "inet6" }, "::1", string],
      // the `mysql` driver
      ["int", { type: 3, length: 11 }, 1, { kind: "number", integer: true }],
      ["text", { type: 252, charsetNr: 33 }, "a", string],
    ] as const)(
      "should describe a %s: %o",
      ([sqlType, column, value, type]) => {
        const expected = {
          id: "a",
          type,
          source: {
            sqlType,
            typeId: "columnType" in column ? column.columnType : column.type,
          },
        };

        expect(getColumn("mysql", column, value)).toStrictEqual(expected);
        expect(getColumn("mysql", column)).toStrictEqual(expected);
      }
    );
  });

  describe("mssql", () => {
    it.for([
      ["bigint", "BigInt", {}, "1", { kind: "bigint" }],
      ["bigint", "IntN", { dataLength: 8 }, "1", { kind: "bigint" }],
      ["int", "IntN", { dataLength: 4 }, 1, { kind: "number", integer: true }],
      ["real", "FloatN", { dataLength: 4 }, 1.5, { kind: "number" }],
      ["bit", "BitN", { dataLength: 1 }, true, { kind: "boolean" }],
      [
        "decimal(10,2)",
        "NumericN",
        { dataLength: 17, precision: 10, scale: 2 },
        1.5,
        { kind: "decimal", precision: 10, scale: 2, as: "number" },
      ],
      [
        "money",
        "MoneyN",
        { dataLength: 8 },
        1.5,
        { kind: "decimal", precision: 19, scale: 4, as: "number" },
      ],
      [
        "smallmoney",
        "MoneyN",
        { dataLength: 4 },
        1.5,
        { kind: "decimal", precision: 10, scale: 4, as: "number" },
      ],
      [
        "nvarchar(20)",
        "NVarChar",
        { dataLength: 40 },
        "a",
        { kind: "string", maxLength: 20 },
      ],
      [
        "varchar(20)",
        "VarChar",
        { dataLength: 20 },
        "a",
        { kind: "string", maxLength: 20 },
      ],
      ["nvarchar(max)", "NVarChar", { dataLength: 65_535 }, "a", string],
      ["uniqueidentifier", "UniqueIdentifier", {}, "a", { kind: "uuid" }],
      ["date", "Date", {}, date, { kind: "date", as: "date" }],
      // a date in 1970 for tedious
      ["time", "Time", {}, date, { kind: "time", as: "date" }],
      [
        "smalldatetime",
        "DateTimeN",
        { dataLength: 4 },
        date,
        { kind: "datetime", as: "date" },
      ],
      [
        "datetimeoffset",
        "DateTimeOffset",
        {},
        date,
        { kind: "datetime", timezone: true, as: "date" },
      ],
      [
        "varbinary",
        "VarBinary",
        { dataLength: 5 },
        Buffer.from("a"),
        { kind: "binary", as: "bytes" },
      ],
      ["Variant", "Variant", {}, 1, { kind: "unknown" }],
    ] as const)(
      "should describe a %s (%s)",
      ([sqlType, name, metadata, value, type]) => {
        const column = { type: { name, id: 1 }, ...metadata };
        const expected = { id: "a", type, source: { sqlType, typeId: 1 } };

        expect(getColumn("mssql", column, value)).toStrictEqual(expected);
        expect(getColumn("mssql", column)).toStrictEqual(expected);
      }
    );

    it("should only tell that a column can be null", () => {
      const type = { name: "Int" };

      expect(getColumn("mssql", { type, flags: 9 })?.nullable).toBe(true);
      expect(getColumn("mssql", { type, flags: 8 })).not.toHaveProperty(
        "nullable"
      );
    });
  });

  describe("how the values are delivered", () => {
    it.for([
      // pg.types.setTypeParser()
      ["a bigint", 20, 1n, { kind: "bigint", as: "bigint" }],
      ["a bigint as number", 20, 1, { kind: "bigint", as: "number" }],
      ["a numeric as number", 1700, 1.5, { kind: "decimal", as: "number" }],
      ["a date as string", 1082, "2025-01-02", { kind: "date", as: "string" }],
      ["a date as number", 1082, 1, { kind: "date", as: "number" }],
      ["a json text", 114, '{"a":1}', { kind: "json", as: "string" }],
      ["a json string", 114, "a", { kind: "json", as: "object" }],
      ["bytes as text", 17, "\\x01", { kind: "binary", as: "string" }],
      ["a parsed text", 25, { a: 1 }, { kind: "json", as: "object" }],
      [
        "an array of bigint",
        1016,
        [1n],
        { kind: "array", item: { kind: "bigint", as: "bigint" } },
      ],
    ] as const)("should follow %s", ([, dataTypeID, value, type]) => {
      expect(getColumn("postgres", { dataTypeID }, value)?.type).toStrictEqual(
        type
      );
    });

    it("should read the first value that isn't null", () => {
      const model = createDriverColumnModel({
        source: {
          database: "postgres",
          columns: [{ name: "a", dataTypeID: 20 }],
        },
        rows: [{ a: null }, { a: null }, { a: 1 }],
      });

      expect(model?.getJsType("a")).toBe("number");
    });
  });

  describe("the names of the columns", () => {
    const create = (names: string[], rows: unknown[], isTransformed = false) =>
      createDriverColumnModel({
        source: {
          database: "postgres",
          columns: names.map((name, index) => {
            return {
              name,
              dataTypeID: index === 0 ? 23 : 25,
            };
          }),
        },
        rows,
        isTransformed,
      });

    it("should be the ones of the rows", () => {
      const model = create(
        ["first_id", "last_name"],
        [{ firstId: 1, lastName: "a" }],
        true
      );

      expect(model?.ids()).toStrictEqual(["firstId", "lastName"]);
      expect(model?.getColumn("firstId")?.type.kind).toBe("number");
      expect(model?.getColumn("lastName")?.type.kind).toBe("string");
    });

    it("should follow the order of the keys of an object", () => {
      // an object lists its integers first: { "1": "x", first_name: 1 }
      const model = create(["first_id", "1"], [{ "1": "x", firstId: 1 }], true);

      expect(model?.ids()).toStrictEqual(["firstId", "1"]);
      expect(model?.getColumn("firstId")?.type.kind).toBe("number");
      expect(model?.getColumn("1")?.type.kind).toBe("string");
    });

    it("should keep the last column of a duplicate name, like the rows", () => {
      const model = create(["a", "a"], [{ a: "x" }]);

      expect(model?.columns).toHaveLength(1);
      expect(model?.getColumn("a")?.type.kind).toBe("string");
    });

    it("should have no model when the names can't be told", () => {
      // no row to know how they are renamed
      expect(create(["first_id"], [], true)).toBeUndefined();
      expect(create(["a", "b"], [{ a: 1 }])).toBeUndefined();
      // ie: pluck() of Knex
      expect(create(["a"], [1])).toBeUndefined();
    });
  });

  it("should have no model without columns, or with several results", () => {
    const create = (columns: unknown[], rows: unknown[] = []) =>
      createDriverColumnModel({
        source: { database: "mysql", columns: columns as never[] },
        rows,
      });
    const column = { name: "a", columnType: 3 };

    expect(create([])).toBeUndefined();
    expect(create([undefined, [column]], [{}, [{ a: 1 }]])).toBeUndefined();
    expect(create([[column], [column]], [[{ a: 1 }]])).toBeUndefined();
    expect(create([column], [{ a: 1 }])?.ids()).toStrictEqual(["a"]);
  });
});

import type { QColumnType } from "@flowblade/core";
import { describe, expect } from "vitest";

import { duckTest as it } from "../../tests/utils/duck-test.ts";
import { duckdbTypeToColumnType } from "./duckdb-column-type.ts";

describe(duckdbTypeToColumnType, () => {
  it.for([
    ["BOOLEAN", { kind: "boolean" }],
    ["TINYINT", { kind: "number", integer: true }],
    ["SMALLINT", { kind: "number", integer: true }],
    ["INTEGER", { kind: "number", integer: true }],
    ["UTINYINT", { kind: "number", integer: true }],
    ["UINTEGER", { kind: "number", integer: true }],
    ["FLOAT", { kind: "number", nonFinite: "string" }],
    ["DOUBLE", { kind: "number", nonFinite: "string" }],
    ["BIGINT", { kind: "bigint" }],
    ["UBIGINT", { kind: "bigint" }],
    ["HUGEINT", { kind: "bigint" }],
    ["DECIMAL(18,3)", { kind: "decimal", precision: 18, scale: 3 }],
    ["VARCHAR", { kind: "string" }],
    ["BLOB", { kind: "binary" }],
    ["DATE", { kind: "date", as: "string", format: "duckdb" }],
    ["TIME", { kind: "time", as: "string", format: "duckdb" }],
    [
      "TIMETZ",
      { kind: "time", timezone: true, as: "string", format: "duckdb" },
    ],
    ["TIMESTAMP", { kind: "datetime", as: "string", format: "duckdb" }],
    ["TIMESTAMP_S", { kind: "datetime", as: "string", format: "duckdb" }],
    ["TIMESTAMP_MS", { kind: "datetime", as: "string", format: "duckdb" }],
    ["TIMESTAMP_NS", { kind: "datetime", as: "string", format: "duckdb" }],
    [
      "TIMESTAMPTZ",
      { kind: "datetime", timezone: true, as: "string", format: "duckdb" },
    ],
    ["INTERVAL", { kind: "interval" }],
    ["UUID", { kind: "uuid" }],
    ["ENUM('a', 'b')", { kind: "enum", values: ["a", "b"] }],
    ["INTEGER[]", { kind: "array", item: { kind: "number", integer: true } }],
    ["VARCHAR[3]", { kind: "array", item: { kind: "string" }, length: 3 }],
    [
      "STRUCT(x INTEGER, y VARCHAR)",
      {
        kind: "object",
        fields: { x: { kind: "number", integer: true }, y: { kind: "string" } },
      },
    ],
    [
      "MAP(VARCHAR, DOUBLE)",
      {
        kind: "map",
        key: { kind: "string" },
        value: { kind: "number", nonFinite: "string" },
      },
    ],
    [
      "UNION(num INTEGER, str VARCHAR)",
      {
        kind: "union",
        variants: {
          num: { kind: "number", integer: true },
          str: { kind: "string" },
        },
      },
    ],
    [
      "STRUCT(items STRUCT(id BIGINT)[])[]",
      {
        kind: "array",
        item: {
          kind: "object",
          fields: {
            items: {
              kind: "array",
              item: { kind: "object", fields: { id: { kind: "bigint" } } },
            },
          },
        },
      },
    ],
  ] as [string, QColumnType][])(
    "should map %s",
    async ([sqlType, expected], { ds }) => {
      const connection = ds.getConnection();
      await connection.run(`CREATE TEMP TABLE t (c ${sqlType})`);
      const result = await connection.runAndReadAll("SELECT c FROM t");

      expect(duckdbTypeToColumnType(result.columnTypes()[0]!)).toStrictEqual(
        expected
      );
    }
  );

  it("should map a tuple to unknown", async ({ ds }) => {
    const result = await ds
      .getConnection()
      .runAndReadAll("SELECT row(1, 'x') AS c");

    expect(duckdbTypeToColumnType(result.columnTypes()[0]!)).toStrictEqual({
      kind: "unknown",
    });
  });

  it("should map the types without equivalent to unknown", async ({ ds }) => {
    const result = await ds.getConnection().runAndReadAll("SELECT NULL AS c");

    expect(duckdbTypeToColumnType(result.columnTypes()[0]!)).toStrictEqual({
      kind: "unknown",
    });
  });
});

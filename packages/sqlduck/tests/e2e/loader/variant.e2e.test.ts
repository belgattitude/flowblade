import type { DuckDBConnection } from "@duckdb/node-api";
import {
  LIST,
  STRUCT,
  VARCHAR,
  listValue,
  structValue,
  variantValue,
  INTEGER,
} from "@duckdb/node-api";
import { describe, expect } from "vitest";
import * as z from "zod";

import { createDuckTest } from "#tests/utils/duck-test.ts";
import {
  loadStrategies,
  strategyTableName,
} from "#tests/utils/load-strategies.ts";

import { Table } from "../../../src/index.ts";
import { DuckTableLoader } from "../../../src/loader/index.ts";
import { zodCodecs } from "../../../src/utils/zod-codecs.ts";

const it = createDuckTest({ threads: 1 });

describe.each(loadStrategies)(
  "VARIANT columns with %s",
  (name, createStrategy) => {
    const loaderOf = (conn: DuckDBConnection) =>
      new DuckTableLoader({ conn, strategy: createStrategy(2048) });

    it("should load scalars, structs, lists and nulls", async ({ conn }) => {
      const table = new Table(strategyTableName("variant", name));
      const { totalRows } = await loaderOf(conn).load({
        table,
        schema: z.strictObject({
          id: z.int32(),
          payload: zodCodecs.variant,
          nullable_payload: z.nullable(zodCodecs.variant),
        }),
        rows: [
          { id: 1, payload: true, nullable_payload: null },
          { id: 2, payload: 42, nullable_payload: 1.5 },
          { id: 3, payload: "text", nullable_payload: "a" },
          { id: 4, payload: 9_007_199_254_740_993n, nullable_payload: null },
          {
            id: 5,
            payload: variantValue(
              structValue({ k: "n" }),
              STRUCT({ k: VARCHAR })
            ),
            nullable_payload: variantValue(listValue([1, 2, 3]), LIST(INTEGER)),
          },
          { id: 6, payload: -(2 ** 63), nullable_payload: null },
          { id: 7, payload: 2n ** 127n, nullable_payload: null },
        ],
        mode: "createOrReplace",
      });

      expect(totalRows).toBe(7);

      const columns = await conn.runAndReadAll(
        `SELECT column_type FROM (DESCRIBE ${table.getFullName()}) WHERE column_name IN ('payload','nullable_payload') ORDER BY column_name`
      );

      expect(columns.getRowObjects()).toStrictEqual([
        { column_type: "VARIANT" },
        { column_type: "VARIANT" },
      ]);

      const rows = await conn.runAndReadAll(
        `SELECT id, variant_typeof(payload) AS t, payload::JSON::VARCHAR AS j,
              nullable_payload::JSON::VARCHAR AS nj
       FROM ${table.getFullName()} ORDER BY id`
      );

      expect(rows.getRowObjects()).toStrictEqual([
        { id: 1, t: "BOOL_TRUE", j: "true", nj: null },
        { id: 2, t: "INT32", j: "42", nj: "1.5" },
        { id: 3, t: "VARCHAR", j: '"text"', nj: '"a"' },
        { id: 4, t: "INT128", j: "9007199254740993", nj: null },
        { id: 5, t: "OBJECT(k)", j: '{"k":"n"}', nj: "[1,2,3]" },
        { id: 6, t: "INT64", j: "-9223372036854775808", nj: null },
        {
          id: 7,
          t: "BIGNUM",
          j: "170141183460469231731687303715884105728",
          nj: null,
        },
      ]);
    });

    it("should reject a wrapped null instead of storing SQL NULL", async ({
      conn,
    }) => {
      const table = new Table(strategyTableName("variant_null", name));

      await expect(
        loaderOf(conn).load({
          table,
          schema: z.strictObject({ payload: z.nullable(zodCodecs.variant) }),
          rows: [{ payload: variantValue(null) }],
          mode: "createOrReplace",
        })
      ).rejects.toThrow(/cannot be written as VARIANT_NULL/);
    });

    it("should reject a bare object or array, which map to several DuckDB types", async ({
      conn,
    }) => {
      const table = new Table(strategyTableName("variant_reject", name));

      await expect(
        loaderOf(conn).load({
          table,
          schema: z.strictObject({
            id: z.int32(),
            payload: zodCodecs.variant,
          }),
          rows: [{ id: 1, payload: { a: 1 } as never }],
          mode: "createOrReplace",
        })
      ).rejects.toThrow(/wrap it with variantValue/);
    });
  }
);

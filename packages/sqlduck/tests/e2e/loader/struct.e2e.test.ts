import type { DuckDBConnection } from "@duckdb/node-api";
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

const schema = z.strictObject({
  id: z.int32(),
  address: z.strictObject({
    street: z.string(),
    zip: z.int32(),
    geo: z.strictObject({ lat: z.float64(), lng: z.float64() }),
  }),
  optional_address: z.nullable(z.strictObject({ city: z.string() })),
  contacts: z.array(z.strictObject({ email: z.email(), score: z.number() })),
  extras: z.strictObject({
    labels: z.array(z.string()),
    amount: z.number().meta({ duckdbType: "DECIMAL(10,2)" }),
    big: zodCodecs.bigintToString,
    seen_at: z.iso.datetime(),
    kind: z.enum(["a", "b"]),
    uid: z.uuid(),
  }),
});

describe.each(loadStrategies)(
  "STRUCT columns with %s",
  (name, createStrategy) => {
    const loaderOf = (conn: DuckDBConnection) =>
      new DuckTableLoader({ conn, strategy: createStrategy(2048) });

    it("should load nested objects, lists of objects and nulls", async ({
      conn,
    }) => {
      const table = new Table(strategyTableName("struct", name));
      const { totalRows } = await loaderOf(conn).load({
        table,
        schema,
        rows: [
          {
            id: 1,
            address: {
              street: "Main",
              zip: 1000,
              geo: { lat: 50.5, lng: 4.25 },
            },
            optional_address: { city: "Brussels" },
            contacts: [
              { email: "a@example.com", score: 1 },
              { email: "b@example.com", score: 2 },
            ],
            extras: {
              labels: ["x", "y"],
              amount: 12.34,
              big: "9223372036854775807",
              seen_at: "2026-01-02T03:04:05.000Z",
              kind: "b",
              uid: "019d2155-d292-71fa-87d7-9d1f1ed83569",
            },
          },
          {
            id: 2,
            address: {
              street: "Side",
              zip: 2000,
              geo: { lat: 0, lng: 0 },
            },
            optional_address: null,
            contacts: [],
            extras: {
              labels: [],
              amount: 0.5,
              big: "-1",
              seen_at: "2026-12-31T23:59:59.000Z",
              kind: "a",
              uid: "ffffffff-ffff-ffff-ffff-ffffffffffff",
            },
          },
        ],
        mode: "createOrReplace",
      });

      expect(totalRows).toBe(2);

      const types = await conn.runAndReadAll(
        `SELECT column_name, column_type FROM (DESCRIBE ${table.getFullName()}) WHERE column_name IN ('address','contacts') ORDER BY column_name`
      );

      expect(types.getRowObjects()).toStrictEqual([
        {
          column_name: "address",
          column_type:
            "STRUCT(street VARCHAR, zip INTEGER, geo STRUCT(lat DOUBLE, lng DOUBLE))",
        },
        {
          column_name: "contacts",
          column_type: "STRUCT(email VARCHAR, score BIGINT)[]",
        },
      ]);

      const rows = await conn.runAndReadAll(
        `SELECT id,
              address.street AS street,
              address.geo.lat AS lat,
              optional_address.city AS city,
              len(contacts)::INTEGER AS n_contacts,
              contacts[1].email AS first_email,
              extras.labels::VARCHAR AS labels,
              extras.amount::VARCHAR AS amount,
              extras.big::VARCHAR AS big,
              extras.seen_at::VARCHAR AS seen_at,
              extras.kind::VARCHAR AS kind,
              extras.uid::VARCHAR AS uid
       FROM ${table.getFullName()} ORDER BY id`
      );

      expect(rows.getRowObjects()).toStrictEqual([
        {
          id: 1,
          street: "Main",
          lat: 50.5,
          city: "Brussels",
          n_contacts: 2,
          first_email: "a@example.com",
          labels: "[x, y]",
          amount: "12.34",
          big: "9223372036854775807",
          seen_at: "2026-01-02 03:04:05",
          kind: "b",
          uid: "019d2155-d292-71fa-87d7-9d1f1ed83569",
        },
        {
          id: 2,
          street: "Side",
          lat: 0,
          city: null,
          n_contacts: 0,
          first_email: null,
          labels: "[]",
          amount: "0.50",
          big: "-1",
          seen_at: "2026-12-31 23:59:59",
          kind: "a",
          uid: "ffffffff-ffff-ffff-ffff-ffffffffffff",
        },
      ]);
    });

    it("should reject a value that is not an object", async ({ conn }) => {
      const table = new Table(strategyTableName("struct_reject", name));

      await expect(
        loaderOf(conn).load({
          table,
          schema: z.strictObject({
            id: z.int32(),
            address: z.strictObject({ street: z.string() }),
          }),
          rows: [{ id: 1, address: "not an object" as never }],
          mode: "createOrReplace",
        })
      ).rejects.toThrow(/createStructConverter/);
    });

    it("should preserve special field names and ignore inherited properties", async ({
      conn,
    }) => {
      const table = new Table(strategyTableName("struct_special_fields", name));
      const specialSchema = z.strictObject({
        data: z.strictObject({
          ["__proto__"]: z.string(),
          constructor: z.optional(z.string()),
        }),
      });
      const specialData = Object.create(null) as Record<string, unknown>;
      Object.defineProperty(specialData, "__proto__", {
        value: "preserved",
        enumerable: true,
      });
      Object.defineProperty(specialData, "constructor", {
        value: undefined,
        enumerable: true,
      });
      await loaderOf(conn).load({
        table,
        schema: specialSchema,
        rows: [
          {
            data: specialData as {
              ["__proto__"]: string;
              constructor: string | undefined;
            },
          },
        ],
        mode: "createOrReplace",
      });

      const rows = await conn.runAndReadAll(
        `SELECT data."__proto__" AS special, data.constructor AS inherited_name FROM ${table.getFullName()}`
      );

      expect(rows.getRowObjects()).toStrictEqual([
        { special: "preserved", inherited_name: null },
      ]);
    });
  }
);

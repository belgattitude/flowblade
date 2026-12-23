import { sql } from "kysely";
import { describe, inject } from "vitest";

import { defineColumnModelE2e } from "../shared/define-column-model-e2e.ts";
import { createPostgresDatasource } from "./create-postgres-datasource.ts";

describe("Postgres e2e column model", () => {
  defineColumnModelE2e({
    createDatasource: () =>
      createPostgresDatasource<unknown>(inject("postgres")),
    select: sql`
      SELECT 1::bigint AS id, 'a'::varchar(20) AS name,
        1.5::numeric(10, 2) AS price, now() AS created_at, true AS active,
        '\\x01'::bytea AS content`,
    expected: [
      {
        id: "id",
        type: { kind: "bigint" },
        source: { sqlType: "int8", typeId: 20 },
      },
      {
        id: "name",
        type: { kind: "string", maxLength: 20 },
        source: { sqlType: "varchar(20)", typeId: 1043 },
      },
      {
        id: "price",
        type: { kind: "decimal", precision: 10, scale: 2 },
        source: { sqlType: "numeric(10,2)", typeId: 1700 },
      },
      {
        id: "created_at",
        type: { kind: "datetime", timezone: true, as: "date" },
        source: { sqlType: "timestamptz", typeId: 1184 },
      },
      {
        id: "active",
        type: { kind: "boolean" },
        source: { sqlType: "bool", typeId: 16 },
      },
      {
        id: "content",
        type: { kind: "binary", as: "bytes" },
        source: { sqlType: "bytea", typeId: 17 },
      },
    ],
  });
});

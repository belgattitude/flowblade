import { sql } from "kysely";
import { describe, inject } from "vitest";

import { defineColumnModelE2e } from "../shared/define-column-model-e2e.ts";
import { createMssqlDatasource } from "./create-mssql-datasource.ts";

describe("MSSQL e2e column model", () => {
  defineColumnModelE2e({
    createDatasource: () => createMssqlDatasource(inject("mssql")),
    // isnull() isn't null, a cast can be
    select: sql`
      SELECT ISNULL(CAST(1 AS bigint), 0) AS id,
        CAST('a' AS nvarchar(20)) AS name,
        CAST(1.5 AS decimal(10, 2)) AS price,
        CAST('2025-01-02' AS datetime2(3)) AS created_at,
        CAST(1 AS bit) AS active,
        CAST(0x01 AS varbinary(5)) AS content`,
    expected: [
      {
        id: "id",
        type: { kind: "bigint" },
        source: { sqlType: "bigint", typeId: 127 },
      },
      {
        id: "name",
        type: { kind: "string", maxLength: 20 },
        nullable: true,
        source: { sqlType: "nvarchar(20)", typeId: 231 },
      },
      {
        id: "price",
        type: { kind: "decimal", precision: 10, scale: 2, as: "number" },
        nullable: true,
        source: { sqlType: "decimal(10,2)", typeId: 106 },
      },
      {
        id: "created_at",
        type: { kind: "datetime", as: "date" },
        nullable: true,
        source: { sqlType: "datetime2", typeId: 42 },
      },
      {
        id: "active",
        type: { kind: "boolean" },
        nullable: true,
        source: { sqlType: "bit", typeId: 104 },
      },
      {
        id: "content",
        type: { kind: "binary", as: "bytes" },
        nullable: true,
        source: { sqlType: "varbinary", typeId: 165 },
      },
    ],
  });
});

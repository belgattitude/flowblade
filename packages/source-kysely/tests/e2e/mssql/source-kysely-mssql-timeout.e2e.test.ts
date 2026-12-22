import { sql } from "kysely";
import { describe, inject } from "vitest";

import { defineTimeoutE2e } from "../shared/define-timeout-e2e.ts";
import { createMssqlDatasource } from "./create-mssql-datasource.ts";

describe("MSSQL e2e timeouts", () => {
  defineTimeoutE2e({
    createDatasource: () =>
      createMssqlDatasource(inject("mssql"), {
        max: 1,
        acquireTimeoutMs: 2000,
      }),
    createTable: sql`CREATE TABLE timeout_e2e (id int)`,
    dropTable: sql`DROP TABLE timeout_e2e`,
    insert: sql`INSERT INTO timeout_e2e VALUES (1)`,
    select: sql<{ id: number }>`SELECT id FROM timeout_e2e`,
    slow: sql`WAITFOR DELAY '00:00:20'`,
  });
});

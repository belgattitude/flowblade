import { sql } from "kysely";
import { describe, inject } from "vitest";

import { defineTimeoutE2e } from "../shared/define-timeout-e2e.ts";
import { createPostgresDatasource } from "./create-postgres-datasource.ts";

describe("Postgres e2e timeouts", () => {
  defineTimeoutE2e({
    createDatasource: () =>
      createPostgresDatasource<unknown>(inject("postgres"), {
        max: 1,
        acquireTimeoutMs: 2000,
      }),
    createTable: sql`CREATE TABLE timeout_e2e (id int)`,
    dropTable: sql`DROP TABLE timeout_e2e`,
    insert: sql`INSERT INTO timeout_e2e VALUES (1)`,
    select: sql<{ id: number }>`SELECT id FROM timeout_e2e`,
    slow: sql`SELECT pg_sleep(20)`,
  });
});

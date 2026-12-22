import { sql } from "kysely";
import { describe, inject } from "vitest";

import {
  defineCancelE2e,
  type CancelE2eDb,
} from "../shared/define-cancel-e2e.ts";
import { createMssqlDatasource } from "./create-mssql-datasource.ts";

describe("MSSQL CrossQuery cancellation e2e tests", () => {
  defineCancelE2e({
    createDatasource: (options) =>
      createMssqlDatasource<CancelE2eDb>(inject("mssql"), options),
    lockTable: sql`SELECT id FROM stock WITH (TABLOCKX, HOLDLOCK)`,
    countBlocked: sql`
      SELECT count(*) AS count FROM sys.dm_exec_requests
      WHERE wait_type LIKE 'LCK%'`,
  });
});

import { sql } from "kysely";
import { describe, inject } from "vitest";

import {
  defineCancelE2e,
  type CancelE2eDb,
} from "../shared/define-cancel-e2e.ts";
import { createPostgresDatasource } from "./create-postgres-datasource.ts";

describe("Postgres CrossQuery e2e tests", () => {
  defineCancelE2e({
    createDatasource: (options) =>
      createPostgresDatasource<CancelE2eDb>(inject("postgres"), options),
    lockTable: sql`LOCK TABLE stock IN ACCESS EXCLUSIVE MODE`,
    countBlocked: sql`
      SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE state = 'active' AND wait_event_type = 'Lock'`,
  });
});

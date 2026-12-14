import { createDb } from "@examples/db-pg/db";
import type { Database } from "@examples/db-pg/kysely-types";
import type { Kysely } from "kysely";

import { serverEnv } from "../../env/server.env.mjs";

const createDbKysely = (): Kysely<Database> =>
  createDb({ connectionString: serverEnv.DB_FLOWBLADE_POSTGRES_DSN });

// @see instrumentation.ts
export const initializeDbKyselyPgConn = (): Kysely<Database> =>
  createDbKysely();

// `next build` imports the routes without the runtime environment: nothing is
// created during the build phase
export const dbKyselyPg =
  process.env.NODE_ENV === "production" &&
  process.env.NEXT_PHASE !== "phase-production-build"
    ? createDbKysely()
    : (
        globalThis as unknown as {
          dbKyselyPgConn: Kysely<Database>;
        }
      ).dbKyselyPgConn;

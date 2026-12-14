import type { DuckDBConnection } from "@duckdb/node-api";
import type { Database as DBKyselyPg } from "@examples/db-pg/kysely-types";
import type { DBKyselySqlServer } from "@examples/db-sqlserver/kysely-types";
import { configure } from "@logtape/logtape";
import type { Kysely } from "kysely";

import { logtapeServerConfig } from "@/server/config/logtape-server.config.ts";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await configure(logtapeServerConfig);
  }

  // Validate the environment when the server starts (the build skips it, see
  // SKIP_ENV_VALIDATION in server.env.mjs): importing it throws when a required
  // variable is missing, rather than failing the first request needing it.
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  ) {
    try {
      await import("./env/server.env.mjs");
    } catch (error) {
      console.error(
        `❌ ${error instanceof Error ? error.message : "Invalid environment"}`
      );
      if (process.env.NODE_ENV === "production") {
        // Throwing isn't enough: next logs the error of the hook and keeps
        // serving. Refuse to start rather than failing the first requests.
        process.exit(1);
      }
    }
  }

  // ##################################################################################
  // # HACK FOR KEEPING ONE INSTANCE OF DATABASES IN DEV MODE                         #
  // # @see https://github.com/vercel/next.js/issues/65350#issuecomment-2831480955    #
  // # In production the kysely connections are created by their config module        #
  // ##################################################################################
  if (
    process.env.NODE_ENV !== "production" &&
    process.env.NEXT_RUNTIME === "nodejs"
  ) {
    try {
      const { initializeDbKyselyMssqlConn } =
        await import("@/server/config/db.kysely-mssql.config");
      console.log(
        '✅ Registering global "dbKyselyMssqlConn" connection from instrumentation.ts'
      );
      (
        globalThis as unknown as {
          dbKyselyMssqlConn: Kysely<DBKyselySqlServer>;
        }
      ).dbKyselyMssqlConn = initializeDbKyselyMssqlConn();
    } catch (error) {
      console.error(
        `❌ Could not initialize "dbKyselyMssqlConn" connection from instrumentation.ts: ${error instanceof Error ? error.message : "unknown error"}`
      );
    }

    try {
      const { initializeDbKyselyPgConn } =
        await import("@/server/config/db.kysely-pg.config");
      console.log(
        '✅ Registering global "dbKyselyPgConn" connection from instrumentation.ts'
      );
      (
        globalThis as unknown as {
          dbKyselyPgConn: Kysely<DBKyselyPg>;
        }
      ).dbKyselyPgConn = initializeDbKyselyPgConn();
    } catch (error) {
      console.error(
        `❌ Could not initialize "dbKyselyPgConn" connection from instrumentation.ts: ${error instanceof Error ? error.message : "unknown error"}`
      );
    }
  }

  // The duckdb connection is created here in every environment: the routes are
  // bundled separately in production and would each get their own database.
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  ) {
    try {
      const { createDuckDbMemoryConnection } =
        await import("@/server/config/db.duckdb-memory.config");
      console.log(
        '✅ Registering global "dbDuckDbMemoryConn" connection from instrumentation.ts'
      );
      (
        globalThis as unknown as {
          dbDuckDbMemoryConn: DuckDBConnection;
        }
      ).dbDuckDbMemoryConn = await createDuckDbMemoryConnection();
    } catch (error) {
      console.error(
        `❌ Could not initialize "dbDuckDbMemoryConn" connection from instrumentation.ts: ${error instanceof Error ? error.message : "unknown error"}`
      );
    }
  }
}

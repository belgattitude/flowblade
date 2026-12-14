import type { DBKyselySqlServer } from "@examples/db-sqlserver/kysely-types";
import {
  createKyselyMssqlDialect,
  TediousConnUtils,
} from "@flowblade/source-kysely";
import { Kysely } from "kysely";
import * as Tedious from "tedious";

import { serverEnv } from "../../env/server.env.mjs";

const maskPII = (param: unknown) =>
  // @todo filter out personal identifiable information
  param;

const createDialect = () => {
  const config = TediousConnUtils.fromJdbcDsn(
    serverEnv.DB_FLOWBLADE_MSSQL_JDBC ?? ""
  );
  return createKyselyMssqlDialect({
    dialectConfig: {
      resetConnectionsOnRelease: false,
      tediousTypes: {
        ...Tedious.TYPES,
        // see https://github.com/kysely-org/kysely/issues/1161#issuecomment-2384539764
        // NVarChar: Tedious.TYPES.VarChar,
        // see https://github.com/kysely-org/kysely/issues/1596#issuecomment-3341591075
        DateTime: Tedious.TYPES.DateTime2,
      },
      validateConnections: false,
    },
    poolOptions: {
      max: 10,
      min: 0,
      propagateCreateError: true,
    },
    tediousConfig: config,
  });
};

const createDbKysely = () =>
  new Kysely<DBKyselySqlServer>({
    dialect: createDialect(),
    log: (event) => {
      if (event.level === "error") {
        console.error("Query failed :", {
          durationMs: event.queryDurationMillis,
          error: event.error,
          params: event.query.parameters.map((param) => maskPII(param)),
          sql: event.query.sql,
        });
      } else {
        console.log("Query executed :", {
          durationMs: event.queryDurationMillis,
          params: event.query.parameters.map((param) => maskPII(param)),
          sql: event.query.sql,
        });
      }
    },
  });

// @see instrumentation.ts
export const initializeDbKyselyMssqlConn = (): Kysely<DBKyselySqlServer> =>
  createDbKysely();

// `next build` imports the routes without the runtime environment: nothing is
// created during the build phase
export const dbKyselyMssql =
  process.env.NODE_ENV === "production" &&
  process.env.NEXT_PHASE !== "phase-production-build"
    ? createDbKysely()
    : (
        globalThis as unknown as {
          dbKyselyMssqlConn: Kysely<DBKyselySqlServer>;
        }
      ).dbKyselyMssqlConn;

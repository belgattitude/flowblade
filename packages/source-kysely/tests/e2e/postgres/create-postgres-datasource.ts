import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { Kysely, PostgresDialect } from "kysely";
import { type Client, Pool } from "pg";
import Cursor from "pg-cursor";

import { KyselyDatasource, withColumnModel } from "../../../src";

/**
 * Serializable connection info, shared from the global setup to the
 * test files through vitest provide / inject.
 */
export type PostgresConnectionInfo = {
  connectionString: string;
};

declare module "vitest" {
  interface ProvidedContext {
    postgres: PostgresConnectionInfo;
  }
}

export type PostgresE2eDb = {
  stock: {
    id: number;
    name: string;
    quantity: number;
  };
};

export const getPostgresConnectionInfo = (
  container: StartedPostgreSqlContainer
): PostgresConnectionInfo => {
  return {
    connectionString: container.getConnectionUri(),
  };
};

export const createPostgresDatasource = <TDatabase = PostgresE2eDb>(
  info: PostgresConnectionInfo,
  {
    max = 6,
    acquireTimeoutMs = 0,
    controlClient,
    cursor = Cursor,
  }: {
    max?: number;
    /** No limit by default. */
    acquireTimeoutMs?: number;
    cursor?: typeof Cursor;
    /** What Kysely opens to cancel a query, `Client` by default. */
    controlClient?: typeof Client;
  } = {}
) =>
  new KyselyDatasource({
    connection: new Kysely<TDatabase>({
      dialect: new PostgresDialect({
        // required by stream()
        cursor,
        ...(controlClient === undefined ? {} : { controlClient }),
        pool: withColumnModel(
          new Pool({
            connectionString: info.connectionString,
            max,
            connectionTimeoutMillis: acquireTimeoutMs,
          })
        ),
      }),
    }),
  });

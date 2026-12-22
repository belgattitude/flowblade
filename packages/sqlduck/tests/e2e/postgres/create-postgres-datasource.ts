import {
  KyselyDatasource,
  type KyselyDatasourceDefaultOptions,
} from "@flowblade/source-kysely";
import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";
import Cursor from "pg-cursor";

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

export const createPostgresDatasource = <TDatabase = unknown>(
  info: PostgresConnectionInfo,
  options?: { defaultOptions?: KyselyDatasourceDefaultOptions }
) =>
  new KyselyDatasource<TDatabase>({
    ...options,
    connection: new Kysely<TDatabase>({
      dialect: new PostgresDialect({
        // required by stream()
        cursor: Cursor,
        pool: new Pool({ connectionString: info.connectionString, max: 6 }),
      }),
    }),
  });

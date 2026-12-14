import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";
import type { PoolConfig } from "pg";
import Cursor from "pg-cursor";

import type { Database } from "./kysely-types.ts";

/**
 * The postgres connection string of the example (see the `.env` file).
 */
export const getConnectionStringFromEnv = (
  env: Record<string, string | undefined> = process.env
): string => {
  const connectionString = env.DB_FLOWBLADE_POSTGRES_DSN;
  if (connectionString === undefined || connectionString === "") {
    throw new Error("DB_FLOWBLADE_POSTGRES_DSN must be configured");
  }
  return connectionString;
};

export type CreateDbParams = {
  /** @default the DB_FLOWBLADE_POSTGRES_DSN environment variable */
  connectionString?: string;
  /** Options of the pg pool (max, idleTimeoutMillis...) */
  pool?: Omit<PoolConfig, "connectionString">;
};

/**
 * Create a Kysely instance connected to the flowblade postgres database.
 *
 * Call `db.destroy()` to close the pool.
 *
 * @example
 * ```typescript
 * const db = createDb();
 * const products = await db
 *   .selectFrom("product")
 *   .select(["id", "name"])
 *   .where("flag_active", "=", true)
 *   .execute();
 * await db.destroy();
 * ```
 */
export const createDb = (params: CreateDbParams = {}): Kysely<Database> => {
  const { connectionString = getConnectionStringFromEnv(), pool } = params;
  return new Kysely<Database>({
    dialect: new PostgresDialect({
      // required by kysely to stream rows (ie: by sqlduck cross database)
      cursor: Cursor,
      pool: new Pool({ ...pool, connectionString }),
    }),
  });
};

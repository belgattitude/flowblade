import type { DatasourceFeatures } from "../datasource/features.interface";

/** Databases known by the adapters that support several of them. */
export type SqlDatabase = "postgres" | "mysql" | "mssql" | "sqlite";

const standardLevels = [
  "read uncommitted",
  "read committed",
  "repeatable read",
  "serializable",
] as const;

const featuresByDatabase: Readonly<
  Record<
    SqlDatabase,
    Pick<DatasourceFeatures, "accessMode" | "isolationLevels">
  >
> = {
  postgres: { isolationLevels: standardLevels, accessMode: true },
  // MySQL and MariaDB
  mysql: { isolationLevels: standardLevels, accessMode: true },
  // the drivers ignore the access mode
  mssql: {
    isolationLevels: [...standardLevels, "snapshot"],
    accessMode: false,
  },
  // always serializable
  sqlite: { isolationLevels: [], accessMode: false },
};

/**
 * The transaction options supported by a database, none when it isn't known.
 */
export const getSqlTransactionFeatures = (
  database: SqlDatabase | undefined
): Pick<DatasourceFeatures, "accessMode" | "isolationLevels"> =>
  database === undefined
    ? { isolationLevels: [], accessMode: false }
    : featuresByDatabase[database];

import type { SqlDatabase } from "@flowblade/core/datasource";

const databases: Readonly<Partial<Record<string, SqlDatabase>>> = {
  postgresql: "postgres",
  mysql: "mysql",
  mssql: "mssql",
  sqlite3: "sqlite",
};

/**
 * The database of a Knex dialect, undefined for the other ones (ie: Oracle).
 *
 * @internal
 */
export const getKnexDatabase = (
  dialect: string | undefined
): SqlDatabase | undefined =>
  dialect !== undefined && Object.hasOwn(databases, dialect)
    ? databases[dialect]
    : undefined;

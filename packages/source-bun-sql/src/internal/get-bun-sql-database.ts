import type { SQL } from "bun";

/** The databases supported by the datasource. */
export type BunSqlDatabase = "postgres" | "sqlite";

const IN_MEMORY = ":memory:";

/**
 * The database of a `Bun.sql` connection.
 *
 * @throws {TypeError} when it isn't supported, or for the client of a single connection (`reserve()`, `begin()`)
 *
 * @internal
 */
export const getBunSqlDatabase = (connection: SQL): BunSqlDatabase => {
  if ("release" in connection || "savepoint" in connection) {
    // its reserve() gives another connection
    throw new TypeError(
      "The connection must be the one created with new SQL(), not the client of reserve() or begin()"
    );
  }
  const { adapter, filename } = connection.options as {
    adapter?: string;
    filename?: unknown;
  };
  if (adapter === "postgres") {
    return adapter;
  }
  if (adapter !== "sqlite") {
    throw new TypeError(
      `The database '${String(adapter)}' isn't supported, only Postgres and SQLite in memory`
    );
  }
  if (filename !== IN_MEMORY) {
    throw new TypeError(
      `Only the SQLite databases in memory ("${IN_MEMORY}") are supported, not the files`
    );
  }
  return adapter;
};

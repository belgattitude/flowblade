import type { CompiledSql } from "@flowblade/sql-tag";
import type { SQL } from "bun";

import { type BunSqlResult, runStatement } from "./run-statement.ts";

/** Shared by the datasources of a transaction and of its savepoints. */
export type SqliteTransactionState = {
  /** By the database, not by the datasource. */
  isRolledBack: boolean;
};

/**
 * @throws {Error} when the database has rolled back the transaction
 *
 * @internal
 */
export const assertNotRolledBack = (state: SqliteTransactionState): void => {
  if (state.isRolledBack) {
    throw new Error(
      "The database rolled back the whole transaction when one of its queries failed"
    );
  }
};

/**
 * `BEGIN` only works without a transaction. The one it opens stays open: it's
 * empty, and nothing can be written outside of it before the final `ROLLBACK`.
 */
const isTransactionEnded = async (client: SQL): Promise<boolean> => {
  try {
    await runStatement(client, { sql: "BEGIN", values: [] });
    return true;
  } catch {
    return false;
  }
};

/**
 * Run a query of a transaction on SQLite, which can end the transaction when the
 * query fails (ie: `INSERT OR ROLLBACK`, `RAISE(ROLLBACK)` in a trigger): the
 * next queries would be written for good. Run them one after the other.
 *
 * @throws {unknown} the error of the database, or an error when it has already ended the transaction
 *
 * @internal
 */
export const runInSqliteTransaction = async (
  client: SQL,
  compiled: CompiledSql,
  state: SqliteTransactionState
): Promise<BunSqlResult> => {
  assertNotRolledBack(state);
  try {
    return await runStatement(client, compiled);
  } catch (error) {
    state.isRolledBack = await isTransactionEnded(client);
    throw error;
  }
};

const conflictPattern =
  /^TransactionContext Error: (?:Failed to commit: )?(?:Conflict on (?:update|tuple deletion)|Catalog write-write conflict on |Transaction conflict: |Attempting to modify table )/i;

/**
 * Whether a DuckDB error is a conflict with a concurrent transaction (of
 * another connection), ie: "TransactionContext Error: Conflict on update!",
 * "Catalog write-write conflict on create...", "Transaction conflict:
 * attempting to update table...", "Attempting to modify table "t" but another
 * transaction has altered this table".
 *
 * Only these known phrases are matched: the messages hold user data (ie: a
 * duplicate key value or a table name containing "conflict").
 *
 * @internal
 */
export const isDuckdbTransactionConflict = (error: unknown): boolean =>
  error instanceof Error && conflictPattern.test(error.message);

const duplicateOnCommitPattern =
  /^TransactionContext Error: Failed to commit: PRIMARY KEY or UNIQUE constraint violation/i;

/**
 * Whether a query found no duplicate key while running, but one when
 * committing: a concurrent query has just inserted it. Run again, an upsert
 * updates the row (and an insert fails with a "Constraint Error").
 *
 * @internal
 */
export const isDuckdbDuplicateOnCommit = (error: unknown): boolean =>
  error instanceof Error && duplicateOnCommitPattern.test(error.message);

import { QQueryConflictError } from "../errors/q-query-conflict-error";
import { QTransactionConflictError } from "../errors/q-transaction-conflict-error";
import { isDriverTransactionConflict } from "./datasource.helpers";
import { findInCauses } from "./find-in-causes";

/**
 * Whether an error (or one of its causes) is a conflict with a concurrent write,
 * that the database has rolled back: running it again is safe, and usually
 * succeeds. Default `shouldRetry` of `withDbRetry()`.
 *
 * It recognizes the `QErrors.QueryConflict` and `QErrors.TransactionConflict` of
 * the datasources, and the deadlocks and serialization failures of the Postgres,
 * SQL Server and MySQL drivers.
 *
 * Not the lost connections: a write may have been committed just before.
 *
 * @example
 * ```typescript
 * import { isTransientDbError } from "@flowblade/core";
 *
 * isTransientDbError(Object.assign(new Error("deadlock"), { code: "40P01" })); // true
 * isTransientDbError(Object.assign(new Error("reset"), { code: "ECONNRESET" })); // false
 * ```
 */
export const isTransientDbError = (error: unknown): boolean =>
  findInCauses(
    error,
    (candidate) =>
      candidate instanceof QQueryConflictError ||
      candidate instanceof QTransactionConflictError ||
      isDriverTransactionConflict(candidate)
  ) !== undefined;

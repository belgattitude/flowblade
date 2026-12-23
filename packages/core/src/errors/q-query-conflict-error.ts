import { addBrand, brandKey, hasBrand } from "../utils/brand";

/**
 * Thrown when a query run outside of a transaction conflicts with a concurrent
 * write (ie: a deadlock, two DuckDB connections updating the same rows), exported as
 * `QErrors.QueryConflict`. The `cause` holds the driver error.
 *
 * The database rolled the statement back: running it again usually succeeds, see
 * the `retry` option of the DuckDB `query()`. In a transaction, the whole transaction must run
 * again: it's reported as a `QErrors.TransactionConflict` instead.
 *
 * `instanceof` also recognizes errors created by another copy of the
 * same @flowblade/core major version (ie: duplicated installs, bundled copies).
 *
 * `statusCode` is the suggested http status (409), recognized by http error
 * helpers (ie: `isErrorWithErrorStatusCode()` from @httpx/exception).
 *
 * @example
 * ```typescript
 * import { QErrors } from "@flowblade/core";
 *
 * try {
 *   await ds.queryOrThrow(updateStock);
 * } catch (e) {
 *   if (e instanceof QErrors.QueryConflict) {
 *     // another connection wrote the same rows, the query can run again
 *     console.error(e.message, e.cause);
 *   }
 *   throw e;
 * }
 * ```
 */
export class QQueryConflictError extends Error {
  static readonly [brandKey]: string = "QQueryConflictError";

  static override [Symbol.hasInstance](value: unknown): boolean {
    return super[Symbol.hasInstance](value) || hasBrand(value, this);
  }

  override readonly name = "QQueryConflictError";
  readonly code = "QUERY_CONFLICT";
  /**
   * Suggested http status code: 409 Conflict
   */
  readonly statusCode = 409 as const;

  /**
   * @param message - the driver error message, prefixed with "Query conflict: "
   * @param options - the driver error as `cause`
   */
  constructor(message: string, options?: ErrorOptions) {
    super(`Query conflict: ${message}`, options);
    addBrand(this, new.target);
  }
}

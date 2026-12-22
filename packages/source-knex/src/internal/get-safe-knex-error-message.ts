import { getErrorMessage } from "@flowblade/core/datasource";

const DRIVER_ERROR_MARKERS = [
  "code",
  "sql",
  "sqlMessage",
  "severity",
  "detail",
  "routine",
  "number",
  "originalError",
] as const;

const isDriverError = (error: unknown): error is Error =>
  error instanceof Error &&
  // DOMException (ie: AbortError) has a legacy numeric `code`
  !(error instanceof DOMException) &&
  DRIVER_ERROR_MARKERS.some((marker) => marker in error);

const getCode = (error: unknown): string => {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === "string" || typeof code === "number"
    ? ` (code ${code})`
    : "";
};

/**
 * Same as `getErrorMessage()` but without anything that could contain a
 * bound value, to use when `logParams` is false.
 *
 * Knex prefixes the driver errors with the query formatted with its bindings
 * and drivers can quote values (ie: `Key (email)=(a@b.c) already exists`): a
 * driver error is replaced by a generic message and its code. The original
 * error is still available as the `cause` of the result.
 *
 * Other errors (abort reasons, Knex usage errors) are kept as is.
 *
 * @internal
 */
export const getSafeKnexErrorMessage = (error: unknown): string => {
  if (Array.isArray(error)) {
    // ie: mssql / tedious throwing an array of errors
    return `Query failed${getCode(error[0])}`;
  }
  if (isDriverError(error)) {
    return `Query failed${getCode(error)}`;
  }
  return getErrorMessage(error);
};

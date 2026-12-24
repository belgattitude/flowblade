import { getErrorMessage } from "@flowblade/core/datasource";

const DRIVER_CODE = /^(?:ERR_)?(?:POSTGRES|SQLITE)_/;

/**
 * Same as `getErrorMessage()` but without anything that could contain a value
 * of the query, to use when `logParams` is false: the databases quote them (ie:
 * `invalid input syntax for type integer: "abc"`). The error is still the
 * `cause` of the result.
 *
 * The other errors (ie: an abort) are kept as is.
 *
 * @internal
 */
export const getSafeBunSqlErrorMessage = (error: unknown): string => {
  const { code, errno } = (error ?? {}) as { code?: unknown; errno?: unknown };
  if (typeof code !== "string" || !DRIVER_CODE.test(code)) {
    return getErrorMessage(error);
  }
  // Postgres: the code of the database is the `errno`
  return `Query failed (code ${typeof errno === "string" ? errno : code})`;
};

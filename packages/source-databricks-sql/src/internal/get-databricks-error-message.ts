import { getErrorMessage } from "@flowblade/core/datasource";

/**
 * Message of an error thrown by `@databricks/sql`.
 *
 * Statement failures are thrown as a `StatusError`, a class that doesn't
 * extend `Error` but carries a string `message`: the core `getErrorMessage()`
 * would reduce it to "Unknown error". Other values use the core helper.
 *
 * @example
 * ```typescript
 * getDatabricksErrorMessage({ name: "Status Error", message: "Table not found" }); // "Table not found"
 * getDatabricksErrorMessage(new Error("boom")); // "boom"
 * getDatabricksErrorMessage(null); // "Unknown error"
 * ```
 */
export const getDatabricksErrorMessage = (error: unknown): string => {
  if (
    typeof error === "object" &&
    error !== null &&
    !(error instanceof Error) &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message !== ""
  ) {
    return error.message;
  }
  return getErrorMessage(error);
};

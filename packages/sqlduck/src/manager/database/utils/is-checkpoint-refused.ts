import { getErrorMessage } from "../../../utils/get-error-message.ts";

/**
 * Whether DuckDB refused a checkpoint because another connection is writing.
 */
export const isCheckpointRefused = (error: unknown): boolean =>
  getErrorMessage(error).includes("other write transactions active");

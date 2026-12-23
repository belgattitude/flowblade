/**
 * Helpers to implement a flowblade datasource (`DatasourceInterface`), exported
 * as `@flowblade/core/datasource`.
 *
 * @example
 * ```typescript
 * import { QMeta } from "@flowblade/core";
 * import {
 *   createQResultError,
 *   createQResultSuccess,
 *   createSqlSpan,
 * } from "@flowblade/core/datasource";
 *
 * const span = createSqlSpan({ sql, params });
 * try {
 *   const rows = await driver.execute(sql, params);
 *   return createQResultSuccess(rows, new QMeta({ name, spans: span }));
 * } catch (error) {
 *   return createQResultError(
 *     { message: String(error), code: "QUERY_FAILED", cause: error },
 *     new QMeta({ name, spans: span })
 *   );
 * }
 * ```
 *
 * @module
 */
export {
  createQResultError,
  createQResultSuccess,
  createSqlSpan,
  getDataOrThrow,
  getOneRowOrThrow,
  toOneRowQResult,
} from "../utils/datasource.factories";
export {
  assertValidDefaultTimeouts,
  combineSignals,
  createQueryFailure,
  createQuerySignal,
  createQueryTimer,
  createSavepointName,
  createSpanLogger,
  createStreamError,
  getErrorMessage,
  isDriverTransactionConflict,
  type SpanLogger,
  type SpanLogMethod,
} from "../utils/datasource.helpers";
export {
  createDriverColumnModel,
  type DriverColumns,
} from "../cm/driver/create-driver-column-model";
export { assertValidDefaultRetry } from "../utils/with-db-retry";
export { assertNumericDelay } from "../utils/assert-numeric-delay";
export {
  getSqlTransactionFeatures,
  type SqlDatabase,
} from "../utils/sql-transaction-features";
export { settleAfterAbort } from "../utils/settle-after-abort";
export {
  type QueryAttempt,
  runQueryWithRetry,
  type RunQueryWithRetryParams,
  runSavepoint,
  type RunSavepointParams,
  runTransaction,
  type RunTransactionParams,
  type TransactionBeginContext,
  type TransactionLogger,
} from "../utils/transaction.factories";

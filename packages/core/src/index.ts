export type {
  DatasourceDefaultOptions,
  DatasourceInterface,
  QueryOneOrThrowOptions,
  QueryOptions,
  QueryOrThrowOptions,
  QueryStreamOptions,
} from "./datasource/datasource.interface";
export type { DatasourceFeatures } from "./datasource/features.interface";
export type {
  DatasourceRetryOptions,
  RetryableQueryOptions,
  RetryOptions,
} from "./datasource/retry.interface";
export type {
  TransactionAccessMode,
  TransactionalDatasourceInterface,
  TransactionDefaultOptions,
  TransactionDatasourceInterface,
  TransactionIsolationLevel,
  TransactionOptions,
  TransactionOrThrowOptions,
  TransactionRetryOptions,
  TransactionScopeInterface,
  SavepointOptions,
  SavepointOrThrowOptions,
  TransactionSavepointInterface,
} from "./datasource/transaction.interface";
/**
 * Errors thrown by flowblade (ie: `QErrors.NoResult`, `QErrors.TooManyResults`),
 * usable with `instanceof` and as types.
 */
export * as QErrors from "./errors/index";
export type {
  QErrorFactory,
  QGetOrThrowErrorFactories,
  QNoResultErrorFactory,
  QOneRowErrorFactories,
  QOneRowNoResultOptions,
  QTooManyResultsErrorFactory,
} from "./errors/q-error-factories";
export {
  QMeta,
  type QMetaJsonifiable,
  type QMetaMapSpan,
  type QMetaSpan,
  type QMetaSpanOfType,
  type QMetaKnownSpan,
  type QMetaMaterializationSpan,
  type QMetaCustomSpan,
  // oxlint-disable-next-line typescript/no-deprecated -- retain legacy span type export
  type QMetaSqlColumn,
  type QMetaSqlSpan,
  type QMetaTransactionSpan,
  type QMetaSavepointSpan,
} from "./meta/q-meta";
export {
  type QColumn,
  type QColumnDefinition,
  type QColumnDisplay,
  QColumnModel,
  type QColumnPatch,
  type QDeepReadonly,
  type QReadonlyColumn,
  type QColumnTypeShorthand,
} from "./cm/q-column-model";
export {
  getColumnJsType,
  type QColumnJsType,
  type QColumnKind,
  type QBigintRepresentation,
  type QBinaryRepresentation,
  type QColumnType,
  type QDecimalRepresentation,
  type QJsonRepresentation,
  type QMapRepresentation,
  type QRepresentations,
  type QTemporalRepresentation,
  withRepresentations,
} from "./cm/q-column-type";
export type { InferQResult } from "./query-result/infer-q-result";
export type { QResultJsonifiable, QResultShape } from "./query-result/q-result";
export { QResult } from "./query-result/q-result";
export type {
  AbortedQError,
  AsyncQResult,
  MapFailedQError,
  QError,
  QErrorCode,
  QueryOneQError,
  QueryQError,
  TooManyResultsQError,
  TransactionQError,
} from "./query-result/types";
export { isTransientDbError } from "./utils/is-transient-db-error";
export { supportsTransactions } from "./utils/supports-transactions";
export { withDbRetry, type WithDbRetryOptions } from "./utils/with-db-retry";
export {
  type BackoffJitter,
  createExponentialBackoff,
  type ExponentialBackoffOptions,
} from "./utils/retry-backoff";

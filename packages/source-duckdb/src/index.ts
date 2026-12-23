export { createDuckdbColumnModel } from "./column-model/create-duckdb-column-model.ts";
export { duckdbTypeToColumnType } from "./column-model/duckdb-column-type.ts";
export {
  DuckdbConnectionManager,
  type DuckdbConnectionManagerParams,
  DuckdbManagerClosedError,
} from "./connection/duckdb-connection-manager.ts";
export type {
  DuckdbAcquireOptions,
  DuckdbConnectionLease,
  DuckdbConnectionProvider,
  DuckdbPriority,
} from "./connection/duckdb-connection-provider.ts";
export { DuckdbQueueFullError } from "./connection/duckdb-queue-full-error.ts";
export {
  DuckdbAcquireTimeoutError,
  DuckdbIdleTimeoutError,
} from "./connection/duckdb-timeout-errors.ts";
export { flowbladeLogtapeDuckdbConfig } from "./config/flowblade-logtape-duckdb.config.ts";
export type {
  DuckdbDatasourceDefaultOptions,
  DuckdbDatasourceParams,
  DuckdbPriorityOptions,
  DuckdbQueryOptions,
  DuckdbQueryStreamOptions,
  DuckdbTransactionDatasource,
  DuckdbTransactionOptions,
  DuckdbTransactionOrThrowOptions,
} from "./datasource/duckdb-datasource.ts";
export { DuckdbDatasource } from "./datasource/duckdb-datasource.ts";
export {
  type DuckdbConnectionLifecycle,
  getConnectionLifecycle,
  isInConnectionTransaction,
  withConnectionLock,
} from "./internal/connection-lock.ts";
export { runOnConnection } from "./internal/run-on-connection.ts";
export { duckdbDefaultLogtapeLogger } from "./logger/duckdb-default-logtape-logger.ts";

// re-export from @flowblade/sql-tag
export { sql, type SqlTag } from "@flowblade/sql-tag";

// re-export from @flowblade/core
export type { QError } from "@flowblade/core";
export { QErrors, QResult } from "@flowblade/core";

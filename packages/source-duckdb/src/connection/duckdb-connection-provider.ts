import type { DuckDBConnection } from "@duckdb/node-api";

/**
 * Priority of a call waiting for a connection. The calls of the same level are
 * served in the order they asked.
 */
export type DuckdbPriority = "low" | "normal" | "high";

export type DuckdbAcquireOptions = {
  /**
   * The highest priority is served first when all the connections are in use.
   * @default "normal"
   */
  priority?: DuckdbPriority | undefined;
  /** Stop waiting for a connection, rejects with the abort reason. */
  signal?: AbortSignal | undefined;
  /**
   * The connection first waits for something else than DuckDB, ie: rows of
   * another database to insert. Until its `takeTurn()`, it's one of the
   * `maxLoadingConnections` of the `DuckdbConnectionManager`, not of its
   * `maxConnections`. A custom provider can ignore it.
   */
  isLoading?: boolean | undefined;
};

export type DuckdbConnectionLease = {
  /** For the exclusive use of the caller until `release()`. */
  readonly connection: DuckDBConnection;
  /**
   * Aborted when the provider needs the connection back, ie: it's closing. The
   * datasource then aborts what runs on the connection, with its reason.
   */
  readonly signal?: AbortSignal;
  /** Give the connection back, calling it more than once is a no-op. */
  readonly release: () => void;
};

/**
 * Gives a DuckDB connection to each query, stream or transaction of a
 * `DuckdbDatasource`, ie: a `DuckdbConnectionManager`.
 */
export interface DuckdbConnectionProvider {
  acquire: (options?: DuckdbAcquireOptions) => Promise<DuckdbConnectionLease>;
  /**
   * Maximum time in milliseconds a connection can be kept without being used,
   * when there is one: a library refuses a longer timeout of its own.
   */
  readonly idleTimeoutMs?: number;
}

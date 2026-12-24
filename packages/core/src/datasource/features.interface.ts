import type { TransactionIsolationLevel } from "./transaction.interface";

/**
 * What a datasource supports. It depends on the adapter and on its database (ie:
 * a Kysely datasource on SQLite has no isolation level), and is known without
 * running a query.
 *
 * @example
 * ```typescript
 * if (ds.features.isolationLevels.includes("serializable")) {
 *   await ds.transaction(fn, { isolationLevel: "serializable" });
 * }
 * ```
 */
export type DatasourceFeatures = {
  /**
   * `transaction()` and `transactionOrThrow()`. False for the datasource of a
   * transaction callback: transactions can't be nested.
   */
  readonly transactions: boolean;
  /** `savepoint()` and `savepointOrThrow()` in a transaction callback. */
  readonly savepoints: boolean;
  /**
   * What the `isolationLevel` option of a transaction accepts. Empty when it
   * can't be set, or when the database isn't known (ie: a custom dialect).
   */
  readonly isolationLevels: readonly TransactionIsolationLevel[];
  /**
   * The `accessMode` option of a transaction (ie: "read only"), ignored
   * otherwise.
   */
  readonly accessMode: boolean;
  /** The `retry` option of the queries. */
  readonly queryRetry: boolean;
  /**
   * A `signal` can stop a running query on the database. Otherwise, the query is
   * only ignored: it runs to its end. See `streamCancellation` for `stream()`.
   */
  readonly queryCancellation: boolean;
  /**
   * The adapter has `stream()`, it throws otherwise. With Kysely and Knex, the
   * driver must support it too (ie: `cursor` or `pg-query-stream` for Postgres),
   * which isn't checked.
   */
  readonly streaming: boolean;
  /**
   * The query of a `stream()` can be stopped on the database, when a `signal` or
   * a `timeout` aborts it. Otherwise, it's only ignored.
   */
  readonly streamCancellation: boolean;
  /**
   * The results can have a column model (`meta.columnModel`). With Kysely, only
   * when its dialect is created with `withColumnModel()`.
   */
  readonly columnModel: boolean;
};

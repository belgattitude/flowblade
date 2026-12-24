import { AsyncLocalStorage } from "node:async_hooks";

import type { DuckDBConnection } from "@duckdb/node-api";
import {
  type DuckdbDatasource,
  getConnectionLifecycle,
  runOnConnection,
  withConnectionLock,
} from "@flowblade/source-duckdb";
import type { Logger } from "@logtape/logtape";

import { sqlduckDefaultLogtapeLogger } from "../../logger/sqlduck-default-logtape-logger.ts";
import { getErrorMessage } from "../../utils/get-error-message.ts";
import { quoteIdentifier, quoteValue } from "../../utils/quote-value.ts";
import { toDuckdbDatasource } from "../../utils/to-duckdb-datasource.ts";
import { ManagerQueryExecutor } from "../core/manager-query-executor.ts";
import type {
  DuckSessionSettings,
  DuckSettingValue,
} from "./duck-settings.types.ts";
import { toSettingLiteral } from "./to-setting-literal.ts";

type SessionSettingsLayer = {
  conn: DuckDBConnection;
  settings: Readonly<Record<string, DuckSettingValue>>;
};

/**
 * The `withSessionSettings` calls enclosing the current async context,
 * outermost first. Lets nested calls restore the enclosing values.
 */
const sessionSettingsStorage = new AsyncLocalStorage<
  readonly SessionSettingsLayer[]
>();

/**
 * Number of `withSessionSettings` calls running on each connection.
 */
const runningCalls = new WeakMap<DuckDBConnection, number>();

/**
 * Number of restores waiting for the end of a stream or a transaction, on each
 * connection.
 */
const waitingRestores = new WeakMap<DuckDBConnection, number>();

const addTo = (
  counts: WeakMap<DuckDBConnection, number>,
  conn: DuckDBConnection,
  value: 1 | -1
): void => {
  const count = (counts.get(conn) ?? 0) + value;
  if (count > 0) {
    counts.set(conn, count);
  } else {
    counts.delete(conn);
  }
};

/**
 * Read the settings of DuckDB, or change them for a callback.
 *
 * Give it a datasource, rather than a connection, to use it with a
 * `DuckdbConnectionManager`.
 *
 * @example
 * ```typescript
 * import { DuckSettingsManager } from "@flowblade/sqlduck";
 * import { DuckdbDatasource } from "@flowblade/source-duckdb";
 *
 * const ds = new DuckdbDatasource({ connection: manager });
 * const settings = new DuckSettingsManager(ds);
 *
 * await settings.withSessionSettings(
 *   { preserve_insertion_order: false },
 *   async (pinned) => await pinned.queryOrThrow(statement)
 * );
 * ```
 */
export class DuckSettingsManager {
  readonly #datasource: DuckdbDatasource;
  readonly #logger: Logger;
  readonly className = "DuckSettingsManager";

  constructor(
    duckdb: DuckdbDatasource | DuckDBConnection,
    params?: { logger?: Logger }
  ) {
    this.#datasource = toDuckdbDatasource(duckdb);
    this.#logger =
      params?.logger ??
      sqlduckDefaultLogtapeLogger.with({
        source: this.className,
      });
  }

  /**
   * Read the current value of DuckDB settings
   *
   * With a `DuckdbConnectionManager`, they are the ones of a new connection,
   * or of the current one in a `withSessionSettings()`, `withConnection()` or
   * transaction callback.
   *
   * @throws {Error} when the settings query fails or returns no rows
   */
  getCurrentSettings = async <T extends string>(
    settings: T[]
  ): Promise<Record<T, string>> => {
    const fnName = `${this.className}.getCurrentSettings`;
    const columns = settings
      .map((s) => `current_setting(${quoteValue(s)}) as ${quoteIdentifier(s)}`)
      .join(",\n");

    const query = `SELECT ${columns}`;

    const rows = await this.#datasource.withConnection(
      async (ds) =>
        await new ManagerQueryExecutor(ds.getConnection(), this.className, {
          logger: this.#logger,
        }).getRowObjectsJS<Record<T, string>>(fnName, query)
    );
    const [firstRow] = rows;
    if (firstRow === undefined) {
      const msg = `Failed to get current settings - no rows returned`;
      this.#logger.error(msg, {
        sql: query,
      });
      throw new Error(msg);
    }
    const currentSettings = {} as Record<T, string>;
    for (const [key, value] of Object.entries(firstRow)) {
      const v = String(value);
      currentSettings[key as T] = v;
    }
    return currentSettings;
  };

  /**
   * Run `fn` with DuckDB settings overridden for one connection only
   * (`SET SESSION`), then restore them, whether `fn` succeeds or not.
   *
   * `fn` receives a datasource that stays on this connection: its queries have
   * the settings. So do the ones of the datasource given to the constructor,
   * and of a `CrossQuery` or a `QueryExporter` using it, when they are called in
   * `fn`.
   *
   * Only session settings are accepted: global ones (ie: `threads`,
   * `wal_autocheckpoint`) would change every connection of the instance,
   * set them when creating the instance instead.
   *
   * With a datasource using a `DuckdbConnectionManager`:
   *
   * - The connection is kept until the end of `fn`, see `withConnection()` of
   *   the datasource: it's one of the `maxConnections`, and the streams left
   *   open are closed. Read them in `fn`.
   * - Concurrent calls work, each one has its own connection.
   *
   * With a single connection:
   *
   * - The queries of the other tasks have the settings too, meanwhile.
   * - Concurrent calls are rejected: they would restore each other's settings.
   * - Restoring uses `RESET SESSION`, which is exact (no rounding of sizes)
   *   but also drops a session override set on the connection before the
   *   call (outside of `withSessionSettings`).
   * - A stream still being read, or a transaction around the call in which a
   *   query has failed, delays the restore until it ends.
   *
   * Calls can be nested: an inner call stays on the same connection, and
   * restores the values of the enclosing one.
   *
   * @throws {Error} when another call is already running on this connection in another task
   * @throws {Error} when a setting can't be set (ie: unknown, global or invalid value), the failed `SET SESSION` error is the cause
   * @throws {unknown} the error of `fn`, or the one of getting a connection of the `DuckdbConnectionManager` (ie: a `DuckdbAcquireTimeoutError`)
   *
   * @example
   * ```typescript
   * const settings = new DuckSettingsManager(ds);
   * const result = await settings.withSessionSettings(
   *   { enable_optimistic_write: false, preserve_insertion_order: false },
   *   async (pinned) => {
   *     const loader = new DuckTableLoader({ conn: pinned.getConnection() });
   *     return await loader.load({ table, schema, rows });
   *   }
   * );
   * ```
   */
  withSessionSettings = async <T>(
    settings: DuckSessionSettings,
    fn: (ds: DuckdbDatasource) => T | Promise<T>
  ): Promise<T> =>
    await this.#datasource.withConnection(
      async (ds) => await this.#runWithSettings(ds, settings, fn)
    );

  readonly #runWithSettings = async <T>(
    ds: DuckdbDatasource,
    settings: DuckSessionSettings,
    fn: (ds: DuckdbDatasource) => T | Promise<T>
  ): Promise<T> => {
    const conn = ds.getConnection();
    const { endSignal } = getConnectionLifecycle(conn);
    const enclosingLayers = sessionSettingsStorage.getStore() ?? [];
    const enclosingCalls = enclosingLayers.filter(
      (layer) => layer.conn === conn
    ).length;
    if ((runningCalls.get(conn) ?? 0) !== enclosingCalls) {
      throw new Error(
        "withSessionSettings is already running on this connection in another task, concurrent calls would restore each other's settings. Use a connection per concurrent task, ie: a datasource with a DuckdbConnectionManager."
      );
    }

    const entries = Object.entries(settings).filter(
      (entry): entry is [string, DuckSettingValue] => entry[1] !== undefined
    );
    const applied: string[] = [];
    addTo(runningCalls, conn, 1);
    try {
      for (const [name, value] of entries) {
        try {
          await withConnectionLock(conn, () =>
            runOnConnection(conn, undefined, () =>
              conn.run(
                `SET SESSION ${quoteIdentifier(name)} = ${toSettingLiteral(value)}`
              )
            )
          );
        } catch (error) {
          throw new Error(
            `Failed to set session setting '${name}' - ${getErrorMessage(error)}`,
            { cause: error }
          );
        }
        applied.push(name);
      }
      this.#logger.debug("Applied session settings {settings}", {
        settings,
      });
      const layers = [
        ...enclosingLayers,
        { conn, settings: Object.fromEntries(entries) },
      ];
      return await sessionSettingsStorage.run(layers, () => fn(ds));
    } finally {
      // Otherwise the connection was given back while `fn` was still running:
      // it's closed, or used by another call
      if (endSignal?.aborted !== true) {
        await this.#restoreSessionSettings(
          conn,
          applied.toReversed(),
          enclosingLayers
        );
      }
      // Nested calls can finish in any order
      addTo(runningCalls, conn, -1);
    }
  };

  /**
   * Restore each setting to the value of the innermost enclosing
   * `withSessionSettings` call, or reset it.
   *
   * DuckDB refuses it while a stream is being read, and in a transaction in
   * which a query has failed: it's then done once they have ended, before the
   * next queries on the connection.
   */
  readonly #restoreSessionSettings = async (
    conn: DuckDBConnection,
    names: readonly string[],
    enclosingLayers: readonly SessionSettingsLayer[]
  ): Promise<void> => {
    if (names.length === 0) {
      return;
    }
    const queries = names.map((name) => {
      const enclosingValue = enclosingLayers.findLast(
        (layer) => layer.conn === conn && name in layer.settings
      )?.settings[name];
      return enclosingValue === undefined
        ? `RESET SESSION ${quoteIdentifier(name)}`
        : `SET SESSION ${quoteIdentifier(name)} = ${toSettingLiteral(enclosingValue)}`;
    });
    const restore = async () => {
      for (const query of queries) {
        await runOnConnection(conn, undefined, () => conn.run(query));
      }
    };
    // After the restore of a nested call that is waiting, never before
    if (!waitingRestores.has(conn)) {
      try {
        await withConnectionLock(conn, restore);
        return;
      } catch (error) {
        this.#logger.debug(
          "The session settings {names} will be restored later - {errorMessage}",
          { names, errorMessage: getErrorMessage(error) }
        );
      }
    }
    // Not awaited: `fn` can return the stream to read, and a transaction would
    // wait for itself. Already in the queue of the connection: it runs before
    // the next queries, and before a manager gets the connection back
    void this.#restoreOnceUnused(conn, names, restore);
  };

  /**
   * Never rejects: a failure is logged.
   */
  readonly #restoreOnceUnused = async (
    conn: DuckDBConnection,
    names: readonly string[],
    restore: () => Promise<void>
  ): Promise<void> => {
    addTo(waitingRestores, conn, 1);
    try {
      await withConnectionLock(conn, restore, { exclusive: true });
    } catch (error) {
      this.#logger.warning(
        "Failed to restore the session settings {names} - {errorMessage}",
        { names, errorMessage: getErrorMessage(error) }
      );
    } finally {
      addTo(waitingRestores, conn, -1);
    }
  };
}

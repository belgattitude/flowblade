import type {
  DuckDBConnection,
  DuckDBType,
  DuckDBValue,
} from "@duckdb/node-api";
import { combineSignals, settleAfterAbort } from "@flowblade/core/datasource";
import {
  getConnectionLifecycle,
  isInConnectionTransaction,
  withConnectionLock,
} from "@flowblade/source-duckdb";
import type { Logger } from "@logtape/logtape";

import {
  createDuckColumnConverters,
  createRawValueSnapshots,
} from "../converter/create-duck-column-converters.ts";
import type { ValueMapperFn } from "../converter/create-duck-column-converters.ts";
import { sqlduckDefaultLogtapeLogger } from "../logger/sqlduck-default-logtape-logger.ts";
import { DuckDatabaseManager } from "../manager/database/duck-database-manager.ts";
import { createTableFromZod } from "../table/create-table-from-zod.ts";
import { getTableCreateFromZod } from "../table/get-table-create-from-zod.ts";
import type { TableCreateOptions } from "../table/get-table-create-from-zod.ts";
import { getErrorMessage } from "../utils/get-error-message.ts";
import { raceAbort } from "../utils/race-abort.ts";
import { rowsToConvertedColumnsChunks } from "../utils/rows-to-converted-columns-chunks.ts";
import type { TableSchemaZod } from "../validation/zod/index.ts";
import { createProgressReporter } from "./progress/progress-reporter.ts";
import { ChunkAppenderStrategy } from "./strategies/chunk-appender/chunk-appender-strategy.ts";
import type {
  LoadMode,
  LoadParams,
  LoadCheckpointOptions,
  LoadResult,
  LoadStrategy,
  LoadStrategySession,
} from "./types.ts";
import { assertPositiveInteger } from "./utils/assert-positive-integer.ts";
import { crossedEveryRows } from "./utils/crossed-every-rows.ts";
import {
  assertSameColumns,
  getExistingColumnNames,
} from "./utils/get-existing-column-names.ts";
import { resolveTableDatabase } from "./utils/resolve-table-database.ts";

/**
 * Time for a source or an `onProgress` to end once aborted. Less than the one of
 * `withConnectionLock()`: the session is closed while it holds the connection.
 */
const LOAD_SETTLE_MS = 500;

/**
 * Iterate over the chunks, without waiting forever for an aborted source that
 * doesn't end.
 *
 * @yields Each chunk
 * @throws {unknown} the error of the source, or the abort reason
 */
async function* iterateUntilAborted<T>(
  chunks: AsyncIterator<T>,
  signal: AbortSignal | undefined
): AsyncGenerator<T, void, undefined> {
  let isReading = false;
  try {
    for (;;) {
      isReading = true;
      // oxlint-disable-next-line no-await-in-loop -- read in order
      const next = await settleAfterAbort(
        chunks.next(),
        signal,
        LOAD_SETTLE_MS
      );
      isReading = false;
      if (next.done === true) {
        return;
      }
      yield next.value;
    }
  } finally {
    const closed = chunks.return?.();
    if (isReading) {
      // waits for the read, which might never end
      void closed?.catch(() => undefined);
    } else {
      await closed;
    }
  }
}

export type DuckTableLoaderParams = {
  conn: DuckDBConnection;
  /**
   * Optional logtape/logger to use for logging.
   * If not provided, a default logger will be used.
   * @see {@link https://github.com/logtape/logtape}
   */
  logger?: Logger;
  /**
   * How rows are written into the table.
   * @default new ChunkAppenderStrategy()
   */
  strategy?: LoadStrategy;
  /**
   * Checkpoint options used by the loads that don't set their own `checkpoint`
   * (a load option replaces the same default option).
   *
   * Use it to compress the in-memory tables of every load, see
   * `LoadCheckpointOptions.onComplete` for the cost and the gain.
   *
   * @example
   * ```typescript
   * const loader = new DuckTableLoader({
   *   conn,
   *   // in-memory tables are compressed once loaded
   *   defaultCheckpoint: { onComplete: true },
   * });
   * ```
   */
  defaultCheckpoint?: LoadCheckpointOptions;
};

/** DuckDB refuses a checkpoint while another connection writes. */
const isCheckpointRefused = (error: unknown): boolean =>
  getErrorMessage(error).includes("other write transactions active");

const modeToCreateOption = {
  create: "CREATE",
  createOrReplace: "CREATE_OR_REPLACE",
  createIfNotExists: "IF_NOT_EXISTS",
} as const satisfies Record<
  Exclude<LoadMode, "append">,
  NonNullable<TableCreateOptions["create"]>
>;

/**
 * Create a table from a Zod schema and load rows into it.
 *
 * @example
 * ```typescript
 * const loader = new DuckTableLoader({
 *   conn,
 *   strategy: new ChunkAppenderStrategy({ chunkSize: 2048 }),
 * });
 *
 * const result = await loader.load({
 *   table: new Table({ name: 'user', database: 'mydb' }),
 *   schema: userSchema,
 *   rows: getUserRows(),
 *   mode: 'createOrReplace',
 *   checkpoint: { everyRows: 1_000_000 },
 *   progress: {
 *     intervalMs: 1000, // 1 second (the default), or everyRows: 100_000
 *     onProgress: ({ totalRows, intervalMs, rowsPerSecond }) => {
 *       // totalRows: rows loaded so far
 *       // intervalMs: time since the previous call
 *       // rowsPerSecond: rate since the previous call
 *       console.log(`${totalRows} rows loaded, ${rowsPerSecond} rows/s over ${intervalMs}ms`);
 *     },
 *   },
 * });
 * ```
 */
export class DuckTableLoader {
  readonly #conn: DuckDBConnection;
  readonly #logger: Logger;
  readonly #strategy: LoadStrategy;
  readonly #defaultCheckpoint: LoadCheckpointOptions;

  constructor(params: DuckTableLoaderParams) {
    this.#conn = params.conn;
    this.#logger = params.logger ?? sqlduckDefaultLogtapeLogger;
    this.#strategy = params.strategy ?? new ChunkAppenderStrategy();
    this.#defaultCheckpoint = params.defaultCheckpoint ?? {};
    assertPositiveInteger(
      this.#defaultCheckpoint.everyRows,
      "defaultCheckpoint.everyRows"
    );
  }

  /**
   * Holds the connection lock (see `withConnectionLock()` from
   * `@flowblade/source-duckdb`) for the whole load: a `DuckdbDatasource`
   * transaction on the same connection waits for the load, and a load run
   * in a transaction callback runs in the transaction (without checkpoints:
   * DuckDB can't checkpoint in a transaction).
   *
   * @throws {Error} when `checkpoint.everyRows`, `progress.everyRows`, `progress.intervalMs` or `strategy.chunkSize` is invalid
   * @throws {Error} when the table database isn't attached, the existing table columns don't match the schema, or mode is 'append' and the table doesn't exist
   * @throws {unknown} the abort reason of `signal`, when aborted
   * @throws {DuckdbIdleTimeoutError} when no row comes for the `idleTimeoutMs` of the connection (2 hours by default)
   */
  load = async <TSchema extends TableSchemaZod>(
    params: LoadParams<TSchema>
  ): Promise<LoadResult> => {
    // Before the lock: invalid options aren't a failed query of a transaction
    this.#assertValidParams(params);
    // also aborted when the DuckdbConnectionManager closes the connection
    const signal = combineSignals(
      params.signal,
      getConnectionLifecycle(this.#conn).closeSignal
    );
    let loadSignal = signal;
    let loaded: { result: LoadResult; reportEnd: () => Promise<void> };
    try {
      loaded = await withConnectionLock(
        this.#conn,
        async (lockSignal) => {
          // also aborted when the rows stop coming: the lock is then released
          loadSignal = combineSignals(signal, lockSignal);
          return await this.#load({ ...params, signal: loadSignal });
        },
        { signal }
      );
    } catch (error) {
      // ie: interrupted while creating the table
      if (loadSignal?.aborted === true) {
        // oxlint-disable-next-line typescript/only-throw-error -- the abort reason, like signal.throwIfAborted()
        throw loadSignal.reason;
      }
      throw error;
    }
    // The rows are committed: neither a slow callback nor an abort can fail the
    // load anymore, or hold the connection
    await loaded.reportEnd();
    return loaded.result;
  };

  readonly #resolveCheckpoint = (
    checkpoint: LoadCheckpointOptions | undefined
  ): LoadCheckpointOptions => {
    return { ...this.#defaultCheckpoint, ...checkpoint };
  };

  /**
   * @throws {Error} when `checkpoint.everyRows`, `progress.everyRows`, `progress.intervalMs` or `strategy.chunkSize` is invalid
   */
  readonly #assertValidParams = (params: LoadParams<TableSchemaZod>): void => {
    const { checkpoint, progress } = params;
    const checkpointEveryRows = checkpoint?.everyRows;
    const strategy = this.#strategy;
    assertPositiveInteger(checkpointEveryRows, "checkpoint.everyRows");
    assertPositiveInteger(progress?.everyRows, "progress.everyRows");
    if (
      progress?.intervalMs !== undefined &&
      !(Number.isFinite(progress.intervalMs) && progress.intervalMs >= 0)
    ) {
      throw new Error(
        `progress.intervalMs must be a non-negative number, got ${progress.intervalMs}`
      );
    }
    assertPositiveInteger(strategy.chunkSize, "strategy.chunkSize");
  };

  /**
   * @throws {unknown} the abort reason of `signal`, when aborted
   * @throws {Error} when mode is 'append' and the table doesn't exist
   * @throws {Error} when the existing table columns don't match the schema, or the table database isn't attached
   */
  readonly #load = async <TSchema extends TableSchemaZod>(
    params: LoadParams<TSchema>
  ): Promise<{
    result: LoadResult;
    /** Report the total to `onProgress`, never throws. */
    reportEnd: () => Promise<void>;
  }> => {
    const { table, schema, rows, mode = "create", progress, signal } = params;
    const strategy = this.#strategy;
    const conn = this.#conn;
    const checkpoint = this.#resolveCheckpoint(params.checkpoint);
    // DuckDB can't checkpoint in a transaction: a failed CHECKPOINT would
    // fail the transaction of the callback the load runs in
    const inTransaction = isInConnectionTransaction(conn);
    const checkpointEveryRows = inTransaction
      ? undefined
      : checkpoint?.everyRows;

    signal?.throwIfAborted();

    const timeStart = performance.now();
    const tableFullName = table.getFullName();

    // A file database is checkpointed by default (the data is written to the
    // file), an in-memory one only when asked (it compresses the table)
    const database = await resolveTableDatabase(conn, table, signal);
    const checkpointOnComplete =
      !inTransaction && (checkpoint?.onComplete ?? database.isFile);

    // The appender strategies write values by position: an existing table
    // must have the schema columns, in the same order.
    const { columnTypes } = getTableCreateFromZod({ table, schema });
    const columnNames = [...columnTypes.keys()] as string[];
    if (mode === "append" || mode === "createIfNotExists") {
      const existingColumns = await getExistingColumnNames(conn, table, signal);
      if (existingColumns === undefined) {
        if (mode === "append") {
          throw new Error(
            `Table '${tableFullName}' does not exist, use mode 'create' or 'createIfNotExists' to create it.`
          );
        }
      } else {
        assertSameColumns(table, existingColumns, columnNames);
      }
    }

    let createTableDDL: string | undefined;
    if (mode !== "append") {
      const created = await createTableFromZod({
        conn,
        logger: this.#logger,
        schema,
        table,
        options: { create: modeToCreateOption[mode] },
        signal,
      });
      createTableDDL = created.ddl;
    }

    // Columns the strategy converts itself are passed as is, only their
    // mutable inputs (Dates, arrays) are copied when the row is read
    const rawValueColumns = strategy.getRawValueColumns?.([
      ...columnTypes.values(),
    ]);
    const isRaw = (i: number) => rawValueColumns?.[i] === true;
    const converters = Object.assign(
      Object.create(null) as Record<string, ValueMapperFn>,
      createDuckColumnConverters(
        Object.fromEntries(
          [...columnTypes].filter((_, i) => !isRaw(i))
        ) as Record<string, DuckDBType>
      ),
      createRawValueSnapshots(
        Object.fromEntries(
          [...columnTypes].filter((_, i) => isRaw(i))
        ) as Record<string, DuckDBType>
      )
    );

    const progressReporter = createProgressReporter(progress);

    // Rows are typed by the schema, the columns come from the same schema
    const columnStream = rowsToConvertedColumnsChunks<Record<string, unknown>>({
      rows,
      chunkSize: strategy.chunkSize,
      columns: columnNames,
      converters,
      signal,
      yieldRequest: progressReporter.yieldRequest,
      // a slow source fills a chunk before anything runs on the connection
      onAsyncRow: getConnectionLifecycle(conn).markActive,
    });

    let totalRows = 0;

    let session: LoadStrategySession | undefined;
    try {
      session = await strategy.open({
        conn,
        table,
        columnNames,
        columnTypes: [...columnTypes.values()],
        logger: this.#logger,
        signal,
      });

      progressReporter.start();
      for await (const dataChunk of iterateUntilAborted(columnStream, signal)) {
        const columns = dataChunk as DuckDBValue[][];

        const appended = session.appendChunk(columns);
        if (appended instanceof Promise) {
          await appended;
        }
        const previousRows = totalRows;
        totalRows += columns[0]?.length ?? 0;

        if (progressReporter.isDue(previousRows, totalRows)) {
          await settleAfterAbort(
            progressReporter.report(totalRows),
            signal,
            LOAD_SETTLE_MS
          );
        }

        if (
          checkpointEveryRows !== undefined &&
          crossedEveryRows(checkpointEveryRows, previousRows, totalRows)
        ) {
          await this.#tryCheckpoint(
            database.name,
            tableFullName,
            "while",
            signal
          );
        }
      }

      const completed = session.complete();
      if (completed instanceof Promise) {
        await completed;
      }
      session = undefined;

      if (checkpointOnComplete) {
        await this.#tryCheckpoint(
          database.name,
          tableFullName,
          "after",
          signal
        );
      }

      const timeMs = Math.round(performance.now() - timeStart);
      this.#logger.info(
        "Loaded {totalRows} rows into table '{table}' in {timeMs}ms",
        {
          table: tableFullName,
          timeMs,
          totalRows,
        }
      );

      return {
        result: {
          timeMs,
          totalRows,
          createTableDDL,
          strategy: strategy.name,
          mode,
        },
        // Progress always ends with the total. The rows are committed: a
        // failing callback is logged, it must not report a failed load (a
        // retry would load the rows twice).
        reportEnd: async () => {
          if (!progressReporter.hasUnreportedRows(totalRows)) {
            return;
          }
          try {
            await progressReporter.report(totalRows);
          } catch (error) {
            this.#logger.warning(
              "onProgress failed after loading {totalRows} rows into table '{table}' - {errorMessage}",
              {
                table: tableFullName,
                totalRows,
                errorMessage: getErrorMessage(error),
              }
            );
          } finally {
            progressReporter.stop();
          }
        },
      };
    } catch (error) {
      if (session !== undefined) {
        await this.#abortSession(
          session,
          { strategy: strategy.name, table: tableFullName },
          signal
        );
      }
      // ie: the interrupted query, or the source aborted with the same signal
      if (signal?.aborted === true) {
        this.#logger.warning(
          "Aborted loading data into table '{table}' after {totalRows} rows",
          {
            table: tableFullName,
            totalRows,
          }
        );
        // Not wrapped so callers can check for an AbortError
        throw signal.reason;
      }
      const errorMessage = getErrorMessage(error);
      this.#logger.error(
        "Failed to load data into table '{table}' after {totalRows} rows - {errorMessage}",
        {
          table: tableFullName,
          totalRows,
          errorMessage,
        }
      );
      throw new Error(
        `Failed to load data into table '${tableFullName}' - ${errorMessage}`,
        {
          cause: error,
        }
      );
    } finally {
      progressReporter.stop();
    }
  };

  /**
   * Close the session of a failed load, a failure is logged: it must not hide
   * the original error.
   *
   * It waits for the query running on the connection, but not the caller of an
   * aborted load. The next queries of the connection run after it.
   */
  readonly #abortSession = async (
    session: LoadStrategySession,
    names: { strategy: string; table: string },
    signal: AbortSignal | undefined
  ): Promise<void> => {
    const closing = (async () => {
      try {
        await session.abort();
      } catch (error) {
        this.#logger.warning(
          "Failed to close the {strategy} session of table '{table}' - {errorMessage}",
          { ...names, errorMessage: getErrorMessage(error) }
        );
      }
    })();
    try {
      await raceAbort(closing, signal);
    } catch {
      // aborted, the session is closed later
    }
  };

  /**
   * Checkpoint the database, a failure is logged: the rows are loaded anyway.
   * Same once `signal` aborts. DuckDB refuses it while another connection
   * writes: that's expected, a next checkpoint writes these rows too.
   */
  readonly #tryCheckpoint = async (
    database: string,
    tableFullName: string,
    phase: "while" | "after",
    signal: AbortSignal | undefined
  ): Promise<void> => {
    try {
      await new DuckDatabaseManager(this.#conn).checkpoint(database, {
        signal,
      });
    } catch (error) {
      if (isCheckpointRefused(error)) {
        this.#logger.debug(
          "Database '{database}' not checkpointed {phase} loading data into table '{table}', another connection is writing",
          { database, phase, table: tableFullName }
        );
        return;
      }
      this.#logger.warning(
        "Failed to checkpoint database '{database}' {phase} loading data into table '{table}' - {errorMessage}",
        {
          database,
          phase,
          table: tableFullName,
          errorMessage: getErrorMessage(error),
        }
      );
    }
  };
}

import type {
  DuckDBConnection,
  DuckDBType,
  DuckDBValue,
} from "@duckdb/node-api";
import type { Logger } from "@logtape/logtape";

import type { Table } from "../objects/table.ts";
import type {
  InferZodRelaxedDataSchema,
  TableSchemaZod,
} from "../validation/zod/index.ts";
import type { OnLoadProgressCb } from "./progress/progress-collector.ts";

/**
 * Rows to load: any sync or async iterable (arrays, generators, streams...).
 */
export type RowStream<T> = Iterable<T> | AsyncIterable<T>;

/**
 * What happens to the target table before the rows are loaded.
 *
 * - `create`: `CREATE TABLE`, fails when the table exists
 * - `createOrReplace`: `CREATE OR REPLACE TABLE`
 * - `createIfNotExists`: `CREATE TABLE IF NOT EXISTS`, an existing table
 *   must have the schema columns
 * - `append`: no DDL, the table must exist with the schema columns
 */
export type LoadMode =
  | "create"
  | "createOrReplace"
  | "createIfNotExists"
  | "append";

export type LoadStrategyContext = {
  conn: DuckDBConnection;
  table: Table;
  /**
   * Names of the table columns, in column order.
   */
  columnNames: string[];
  /**
   * DuckDB types of the table columns, in column order.
   */
  columnTypes: DuckDBType[];
  logger: Logger;
  /**
   * Aborted when the load is. Run each DuckDB call with `runOnConnection()`
   * from `@flowblade/source-duckdb`, for the other queries of the connection
   * not to be interrupted.
   */
  signal?: AbortSignal | undefined;
};

/**
 * A strategy session writes the converted chunks of a single load.
 *
 * Either `complete` is called once all chunks are appended, or `abort` is
 * called after a failure (including a failing `complete`).
 */
export interface LoadStrategySession {
  /**
   * Append one chunk of columns (column-major, at most `chunkSize` rows).
   */
  appendChunk: (columns: DuckDBValue[][]) => void | Promise<void>;
  /**
   * Make all appended data visible and release resources.
   */
  complete: () => void | Promise<void>;
  /**
   * Release resources after a failure, may throw (errors are logged).
   */
  abort: () => void | Promise<void>;
}

/**
 * How the converted rows are written into the table.
 */
export interface LoadStrategy {
  readonly name: string;
  /**
   * Maximum number of rows per chunk handed to `appendChunk`, a positive
   * integer.
   */
  readonly chunkSize: number;
  /**
   * Optional: for each column (in column order), whether the strategy
   * converts the values itself. The chunks then hold the values of the rows
   * as is for these columns, instead of the DuckDB values of
   * `DuckValueConverter`.
   */
  readonly getRawValueColumns?: (
    columnTypes: readonly DuckDBType[]
  ) => readonly boolean[];
  open: (context: LoadStrategyContext) => Promise<LoadStrategySession>;
}

/**
 * Ignored when the load runs in a `DuckdbDatasource` transaction callback:
 * DuckDB can't checkpoint in a transaction.
 */
export type LoadCheckpointOptions = {
  /**
   * Checkpoint the database each time N more rows are loaded, at the end
   * of the chunk crossing the threshold.
   */
  everyRows?: number;
  /**
   * Checkpoint the database once all rows are loaded.
   *
   * - **File database**: the checkpoint writes the data, compressed, to the
   *   file.
   * - **In-memory database**: a loaded table is kept uncompressed, a
   *   checkpoint compresses it in memory. It is opt-in: it costs time and
   *   only pays off for tables that live long (ie: cached ones).
   *
   * Measured with DuckDB 2.0.1 on in-memory tables of rows made of an
   * integer, a random float, a short string and a random UUID:
   *
   * | Rows | Load | Checkpoint | Memory before / after |
   * | --- | --- | --- | --- |
   * | 100k | 75 ms | 30 ms | 8 / 4 MB |
   * | 1M | 528 ms | 42 ms | 82 / 39 MB |
   * | 5M | 2615 ms | 144 ms | 410 / 194 MB |
   *
   * So about 30 ms plus 25 ms per million rows (5 to 8% of the load for
   * large tables), and a 2x smaller table. The gain depends on the data:
   * repetitive values (ie: 100 distinct integers, 1000 distinct strings)
   * shrank 10x (96 to 9 MB for 3M rows), random values compress little.
   * DuckDB may make other writers on the database wait during a checkpoint.
   *
   * Defaults to the `defaultCheckpoint` of the loader, then to `true` when
   * the table database is stored in a file and `false` for in-memory
   * databases (the database is `table.databaseName` or the current database).
   *
   * @default true for a file database, false for an in-memory one
   * @example
   * ```typescript
   * await loader.load({
   *   table,
   *   schema,
   *   rows,
   *   // keep the in-memory table compressed
   *   checkpoint: { onComplete: true },
   * });
   * ```
   */
  onComplete?: boolean;
};

export type LoadProgressOptions = {
  /**
   * Called during the load, and once at the end when the last rows were
   * not reported yet. Awaited when it returns a promise (backpressure).
   * An error during the load fails it, an error in the final call (rows
   * already committed) is logged as a warning.
   */
  onProgress: OnLoadProgressCb;
} & (
  | {
      /**
       * Call `onProgress` at the end of the first chunk loaded after N
       * milliseconds since the previous call (or the start of the load),
       * `0` calls it after every chunk.
       * @default 1000 (1 second)
       */
      intervalMs?: number;
      everyRows?: never;
    }
  | {
      /**
       * Call `onProgress` each time N more rows are loaded, at the end of
       * the chunk crossing the threshold. Replaces `intervalMs`.
       */
      everyRows: number;
      intervalMs?: never;
    }
);

export type LoadParams<out TSchema extends TableSchemaZod> = {
  /**
   * The target table.
   */
  table: Table;
  /**
   * Zod schema of the table, used to generate the `CREATE TABLE` DDL and
   * to convert row values to DuckDB types.
   */
  schema: TSchema;
  /**
   * Rows to load: any sync or async iterable (arrays, generators...).
   */
  rows: RowStream<InferZodRelaxedDataSchema<TSchema>>;
  /**
   * @default 'create'
   */
  mode?: LoadMode;
  checkpoint?: LoadCheckpointOptions;
  progress?: LoadProgressOptions;
  /**
   * Aborts the load, `load` then rejects with `signal.reason` and closes
   * `rows`. The table is still created and the chunks loaded before the
   * abort are kept, but no checkpoint happens.
   */
  signal?: AbortSignal;
};

export type LoadResult = {
  /**
   * Total time taken to load the data in milliseconds.
   */
  timeMs: number;
  /**
   * Total number of rows loaded.
   */
  totalRows: number;
  /**
   * The DDL statement used to create the table, `undefined` in `append`
   * mode.
   */
  createTableDDL: string | undefined;
  /**
   * Name of the strategy used.
   */
  strategy: string;
  mode: LoadMode;
};

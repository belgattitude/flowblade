import fs from "node:fs";

import { type DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";

export type CsvToParquetConverterOptions = {
  /** DuckDB `memory_limit`, ie: `"4GB"`, DuckDB's default otherwise */
  memoryLimit?: string;
  /** DuckDB `threads`, the number of cores otherwise */
  threads?: number;
};

export type CsvToParquetOptions = {
  /**
   * DuckDB types of some columns, the other ones are detected. Give codes
   * with leading zeros (EAN, GTIN, ISBN) as `VARCHAR`: detected as numbers,
   * `0700890909024` would become `700890909024`.
   *
   * @example { gtin: "VARCHAR" }
   */
  columnTypes?: Record<string, string>;
  /**
   * Rows read to detect the types, `-1` reads the whole file (slower, but no
   * error on a value that doesn't fit the type detected at the start)
   * @default 20_480 (DuckDB's default)
   */
  sampleSize?: number;
  /** @default "zstd" */
  compression?: "zstd" | "snappy" | "gzip" | "uncompressed";
  /**
   * Parquet format version: v2 has the newer encodings (delta, byte stream
   * split), smaller files, read by DuckDB, Arrow, Spark, Polars...
   * @default "v2"
   */
  parquetVersion?: "v1" | "v2";
  /** Rows per row group, DuckDB's default otherwise */
  rowGroupSize?: number;
  /** Called about every `progressIntervalMs` with a percentage (0-100) */
  onProgress?: (percentage: number) => void;
  /** @default 500 */
  progressIntervalMs?: number;
};

export type ParquetFile = {
  path: string;
  rows: number;
  size: number;
  durationMs: number;
};

/** A SQL string literal */
const toSqlString = (value: string): string =>
  `'${value.replaceAll("'", "''")}'`;

/**
 * Converts CSV files to Parquet (v2, zstd by default) with DuckDB: the CSV is streamed, the
 * conversion can be larger than the memory (DuckDB spills to disk).
 *
 * The Parquet file is written to `<file>.part`, then renamed: a failed
 * conversion leaves the previous file.
 *
 * @example
 * ```typescript
 * using converter = await CsvToParquetConverter.create();
 * const parquet = await converter.convert("gtin.csv", "gtin.parquet", {
 *   columnTypes: { gtin: "VARCHAR" },
 * });
 * ```
 */
export class CsvToParquetConverter implements Disposable {
  readonly #instance: DuckDBInstance;
  readonly #connection: DuckDBConnection;

  private constructor(instance: DuckDBInstance, connection: DuckDBConnection) {
    this.#instance = instance;
    this.#connection = connection;
  }

  static async create(
    options: CsvToParquetConverterOptions = {}
  ): Promise<CsvToParquetConverter> {
    const instance = await DuckDBInstance.create(":memory:", {
      ...(options.memoryLimit === undefined
        ? {}
        : { memory_limit: options.memoryLimit }),
      ...(options.threads === undefined
        ? {}
        : { threads: String(options.threads) }),
    });
    const connection = await instance.connect();
    // the progress of a query is only tracked with the progress bar enabled
    await connection.run(
      "SET enable_progress_bar = true; SET enable_progress_bar_print = false;"
    );
    return new CsvToParquetConverter(instance, connection);
  }

  /** The `COPY` statement of a conversion */
  static buildCopySql(
    csvFile: string,
    parquetFile: string,
    options: CsvToParquetOptions = {}
  ): string {
    const {
      columnTypes = {},
      sampleSize,
      compression = "zstd",
      parquetVersion = "v2",
    } = options;
    const types = Object.entries(columnTypes).map(
      ([column, type]) => `${toSqlString(column)}: ${toSqlString(type)}`
    );
    const readOptions = [
      "header = true",
      ...(types.length === 0 ? [] : [`types = {${types.join(", ")}}`]),
      ...(sampleSize === undefined ? [] : [`sample_size = ${sampleSize}`]),
    ];
    const copyOptions = [
      "FORMAT parquet",
      `COMPRESSION ${compression}`,
      `PARQUET_VERSION ${parquetVersion}`,
      ...(options.rowGroupSize === undefined
        ? []
        : [`ROW_GROUP_SIZE ${options.rowGroupSize}`]),
    ];
    return [
      `COPY (SELECT * FROM read_csv(${toSqlString(csvFile)}, ${readOptions.join(", ")}))`,
      `TO ${toSqlString(parquetFile)} (${copyOptions.join(", ")})`,
    ].join("\n");
  }

  async convert(
    csvFile: string,
    parquetFile: string,
    options: CsvToParquetOptions = {}
  ): Promise<ParquetFile> {
    if (!fs.existsSync(csvFile)) {
      throw new Error(`The csv file doesn't exist: ${csvFile}`);
    }
    const partialFile = `${parquetFile}.part`;
    const startedAt = performance.now();
    const { onProgress, progressIntervalMs = 500 } = options;
    // the query runs in a DuckDB thread: the event loop is free to poll
    const timer =
      onProgress === undefined
        ? undefined
        : setInterval(() => {
            const { percentage } = this.#connection.progress;
            if (percentage >= 0) {
              onProgress(percentage);
            }
          }, progressIntervalMs);
    try {
      const result = await this.#connection.run(
        CsvToParquetConverter.buildCopySql(csvFile, partialFile, options)
      );
      fs.renameSync(partialFile, parquetFile);
      return {
        path: parquetFile,
        rows: result.rowsChanged,
        size: fs.statSync(parquetFile).size,
        durationMs: performance.now() - startedAt,
      };
    } catch (error) {
      fs.rmSync(partialFile, { force: true });
      throw error;
    } finally {
      clearInterval(timer);
    }
  }

  /** Stops the running conversion, which then rejects */
  interrupt(): void {
    this.#connection.interrupt();
  }

  close(): void {
    this.#connection.closeSync();
    this.#instance.closeSync();
  }

  [Symbol.dispose](): void {
    this.close();
  }
}

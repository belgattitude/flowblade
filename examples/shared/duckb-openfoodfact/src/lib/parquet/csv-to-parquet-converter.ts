import fs from "node:fs";

import { type DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";

import { type CsvSchema, toSqlString } from "./csv-schema.ts";

export type CsvToParquetConverterOptions = {
  /** DuckDB `memory_limit`, ie: `"4GB"`, DuckDB's default otherwise */
  memoryLimit?: string;
  /** DuckDB `threads`, the number of cores otherwise */
  threads?: number;
};

export type CsvToParquetOptions = {
  /**
   * The format, columns and types of the csv, and the columns of the Parquet
   * file. Give codes with leading zeros (EAN, GTIN, ISBN) as `VARCHAR`.
   */
  schema: CsvSchema;
  /** @default "zstd" */
  compression?: "zstd" | "snappy" | "gzip" | "uncompressed";
  /**
   * zstd level, 1 (fast) to 22 (small): ignored for the other compressions
   * @default 6 (DuckDB's default is 3)
   */
  compressionLevel?: number;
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

/**
 * Converts CSV files to Parquet (v2, zstd level 6 by default) with DuckDB, with an
 * explicit schema (no type detection): the CSV is streamed, the conversion
 * can be larger than the memory (DuckDB spills to disk).
 *
 * The Parquet file is written to `<file>.part`, then renamed: a failed
 * conversion leaves the previous file.
 *
 * @example
 * ```typescript
 * using converter = await CsvToParquetConverter.create();
 * const parquet = await converter.convert("gtin.csv", "gtin.parquet", {
 *   schema: new CsvSchema({ columns: { gtin: "VARCHAR", price: "DOUBLE" } }),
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
    options: CsvToParquetOptions
  ): string {
    const {
      schema,
      compression = "zstd",
      compressionLevel = 6,
      parquetVersion = "v2",
    } = options;
    const copyOptions = [
      "FORMAT parquet",
      `COMPRESSION ${compression}`,
      ...(compression === "zstd"
        ? [`COMPRESSION_LEVEL ${compressionLevel}`]
        : []),
      `PARQUET_VERSION ${parquetVersion}`,
      ...(options.rowGroupSize === undefined
        ? []
        : [`ROW_GROUP_SIZE ${options.rowGroupSize}`]),
    ];
    return [
      `COPY (SELECT ${schema.toSelectSql()} FROM ${schema.toReadCsvSql(csvFile)})`,
      `TO ${toSqlString(parquetFile)} (${copyOptions.join(", ")})`,
    ].join("\n");
  }

  async convert(
    csvFile: string,
    parquetFile: string,
    options: CsvToParquetOptions
  ): Promise<ParquetFile> {
    if (!fs.existsSync(csvFile)) {
      throw new Error(`The csv file doesn't exist: ${csvFile}`);
    }
    options.schema.assertHeader(csvFile);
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

import type { DuckDBType } from "@duckdb/node-api";

import type {
  LoadStrategy,
  LoadStrategyContext,
  LoadStrategySession,
} from "../../types.ts";
import {
  openChunkAppenderSession,
  resolveAppenderOptions,
} from "../appender-session.ts";
import {
  createDataChunkWriter,
  getNativeWriterColumns,
} from "./create-data-chunk-writer.ts";

export type NativeChunkAppenderStrategyOptions = {
  /**
   * Number of rows per DuckDB data chunk, between 1 and 2048.
   * @default 2048
   */
  chunkSize?: number;
  /**
   * Flush the appender (`appender.flushSync()`) each time N more rows are
   * appended, at the end of the chunk crossing the threshold. See
   * `ChunkAppenderStrategy`.
   * @default 204_800 (100 chunks of 2048 rows)
   */
  flushEveryRows?: number;
  /**
   * Write `VARCHAR` columns without one native call per string: strings of up
   * to 12 UTF-8 bytes (ASCII and 2 bytes characters) are written inline in the
   * DuckDB vector, the others (ie: ean13 barcodes, uuids) point in one heap
   * string assigned once per chunk. Up to ~10x faster on short strings and 2-3x
   * on long ones. It relies on the `duckdb_string_t` memory layout: set to
   * `false` to assign each string with its own native call.
   * @default true
   */
  fastStrings?: boolean;
};

/**
 * **Experimental**: same as `ChunkAppenderStrategy`, but the data chunks are
 * written directly in the native DuckDB vectors (typed arrays and bulk copies)
 * instead of node-api per item vectors. The columns written natively get the
 * values of the rows as is: ISO strings, Dates, safe integers and dashed uuids
 * are converted without a BigInt or a DuckDB value per item, other inputs go
 * through the usual converters. About 2x faster than `ChunkAppenderStrategy`
 * on simple columns, and 1.5x (Node) to 2x (Bun) on the full supported
 * schema and on nested structs.
 *
 * Every type a Zod schema maps to is written natively, nested in structs and
 * lists too (VARIANT values are encoded by node-api's variant vector). The
 * other DuckDB types (ie: TIME, BLOB, MAP), which only a direct session can
 * write, are written by node-api, and so is a STRUCT or LIST holding one. So
 * is every column when the native bindings used by `@duckdb/node-api` can't be
 * loaded (or on big endian platforms). The columns written natively are logged
 * at the debug level.
 *
 * It relies on the `@duckdb/node-bindings` functions node-api itself uses, which
 * aren't a public API: the behavior may change between `@duckdb/node-api`
 * versions. The error of an invalid value names its column (ie:
 * `Column 'age' - number out of int32 range`) and its message differs from the
 * one of `ChunkAppenderStrategy`.
 *
 * @example
 * ```typescript
 * const loader = new DuckTableLoader({
 *   conn,
 *   strategy: new NativeChunkAppenderStrategy({ chunkSize: 2048 }),
 * });
 * ```
 */
export class NativeChunkAppenderStrategy implements LoadStrategy {
  readonly name = "nativeChunkAppender";
  readonly chunkSize: number;
  readonly #flushEveryRows: number;
  readonly #fastStrings: boolean;

  constructor(options?: NativeChunkAppenderStrategyOptions) {
    const { chunkSize, flushEveryRows } = resolveAppenderOptions(options);
    this.chunkSize = chunkSize;
    this.#flushEveryRows = flushEveryRows;
    this.#fastStrings = options?.fastStrings ?? true;
  }

  /**
   * The columns written natively get the values of the rows as is: the
   * writer converts them without a DuckDB value per item.
   */
  readonly getRawValueColumns = (
    columnTypes: readonly DuckDBType[]
  ): readonly boolean[] => getNativeWriterColumns(columnTypes);

  open = async (context: LoadStrategyContext): Promise<LoadStrategySession> => {
    const { table, columnNames, columnTypes, logger } = context;
    const writeChunk = createDataChunkWriter(columnTypes, {
      columnNames,
      fastStrings: this.#fastStrings,
      rawValues: true,
    });
    const nativeColumns = getNativeWriterColumns(columnTypes);
    logger.debug(
      "Native chunk writer for table '{table}': {nativeCount}/{total} columns written natively, node-api for: {fallback}",
      {
        table: table.getFullName(),
        nativeCount: nativeColumns.filter(Boolean).length,
        total: columnTypes.length,
        fallback: columnNames
          .filter((_, i) => nativeColumns[i] !== true)
          .join(", "),
      }
    );
    return await openChunkAppenderSession({
      ...context,
      flushEveryRows: this.#flushEveryRows,
      fillChunk: writeChunk,
    });
  };
}

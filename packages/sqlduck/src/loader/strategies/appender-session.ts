import { DuckDBDataChunk } from "@duckdb/node-api";
import type {
  DuckDBConnection,
  DuckDBType,
  DuckDBValue,
} from "@duckdb/node-api";
import { runOnConnection } from "@flowblade/source-duckdb/connection";

import type { Table } from "../../objects/table.ts";
import type { LoadStrategySession } from "../types.ts";
import {
  assertPositiveInteger,
  MAX_CHUNK_SIZE,
} from "../utils/assert-positive-integer.ts";
import { crossedEveryRows } from "../utils/crossed-every-rows.ts";

/**
 * Rows between two appender flushes, 100 chunks of 2048 rows.
 */
export const DEFAULT_FLUSH_EVERY_ROWS = 204_800;

/**
 * Apply the defaults of the options shared by the appender strategies.
 *
 * @throws {Error} when `chunkSize` isn't between 1 and 2048, or `flushEveryRows` isn't a positive integer
 */
export const resolveAppenderOptions = (
  options: { chunkSize?: number; flushEveryRows?: number } | undefined
): { chunkSize: number; flushEveryRows: number } => {
  const {
    chunkSize = MAX_CHUNK_SIZE,
    flushEveryRows = DEFAULT_FLUSH_EVERY_ROWS,
  } = options ?? {};
  assertPositiveInteger(chunkSize, "chunkSize", MAX_CHUNK_SIZE);
  assertPositiveInteger(flushEveryRows, "flushEveryRows");
  return { chunkSize, flushEveryRows };
};

type AppenderTarget = {
  conn: DuckDBConnection;
  table: Table;
  signal?: AbortSignal | undefined;
};

/**
 * Open the DuckDB appender of a table.
 */
export const createTableAppender = async ({
  conn,
  table,
  signal,
}: AppenderTarget) =>
  await runOnConnection(conn, signal, () =>
    conn.createAppender(table.tableName, table.schemaName, table.databaseName)
  );

/**
 * Run synchronous calls of an appender once the connection is free: they
 * would block the process until the end of the query running on it.
 */
export const runOnAppender = async (
  { conn, signal }: Pick<AppenderTarget, "conn" | "signal">,
  fn: () => void
): Promise<void> => {
  // oxlint-disable-next-line typescript/require-await -- a throw has to reject
  await runOnConnection(conn, signal, async () => {
    fn();
  });
};

export type TableAppender = Awaited<ReturnType<typeof createTableAppender>>;

/**
 * Flush then close the appender.
 */
export const completeAppender = (appender: TableAppender): void => {
  appender.flushSync();
  appender.closeSync();
};

/**
 * Session appending one DuckDB data chunk per chunk of columns, `fillChunk`
 * decides how the chunk is filled. The appender is flushed each time
 * `flushEveryRows` more rows are appended.
 */
export const openChunkAppenderSession = async (
  params: AppenderTarget & {
    columnTypes: DuckDBType[];
    flushEveryRows: number;
    fillChunk: (chunk: DuckDBDataChunk, columns: DuckDBValue[][]) => void;
  }
): Promise<LoadStrategySession> => {
  const { columnTypes, flushEveryRows, fillChunk } = params;
  const appender = await createTableAppender(params);
  let totalRows = 0;
  return {
    appendChunk: async (columns) => {
      const chunk = DuckDBDataChunk.create(columnTypes);
      fillChunk(chunk, columns);
      await runOnAppender(params, () => {
        appender.appendDataChunk(chunk);
        const previousRows = totalRows;
        totalRows += columns[0]?.length ?? 0;
        if (crossedEveryRows(flushEveryRows, previousRows, totalRows)) {
          appender.flushSync();
        }
      });
    },
    complete: async () => {
      await runOnAppender(params, () => {
        completeAppender(appender);
      });
    },
    abort: async () => {
      await runOnAppender({ conn: params.conn }, () => {
        appender.closeSync();
      });
    },
  };
};

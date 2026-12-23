import type { DriverColumns } from "@flowblade/core/datasource";
import type { DatabaseConnection, QueryExecutor } from "kysely";

/**
 * What the driver tells about the columns of a query. The dialects of Kysely drop
 * it: `withColumnModel()` reads it from the driver.
 */
export type ColumnsCapture = {
  source?: DriverColumns | undefined;
};

let current: ColumnsCapture | undefined;

/**
 * The capture of the query being sent, undefined for the ones that aren't run by a
 * datasource.
 *
 * @internal
 */
export const getColumnsCapture = (): ColumnsCapture | undefined => current;

/** The dialects call their driver synchronously in `executeQuery()`. */
const runWithCapture = <T>(capture: ColumnsCapture, run: () => T): T => {
  const previous = current;
  current = capture;
  try {
    return run();
  } finally {
    current = previous;
  }
};

/**
 * An executor for one query, giving its columns to `capture`.
 *
 * @internal
 */
export const captureColumns = (
  executor: QueryExecutor,
  capture: ColumnsCapture
): QueryExecutor =>
  executor.withConnectionProvider({
    provideConnection: async (consumer, options) =>
      await executor.provideConnection(async (connection) => {
        // Kysely checks which optional methods exist
        const captured: DatabaseConnection = {
          executeQuery: async (compiledQuery, queryOptions) =>
            await runWithCapture(capture, () =>
              connection.executeQuery(compiledQuery, queryOptions)
            ),
          streamQuery: (...args) => connection.streamQuery(...args),
          ...(connection.cancelQuery && {
            cancelQuery: connection.cancelQuery.bind(connection),
          }),
          ...(connection.collectSessionInfo && {
            collectSessionInfo: connection.collectSessionInfo.bind(connection),
          }),
          ...(connection.killSession && {
            killSession: connection.killSession.bind(connection),
          }),
        };
        return await consumer(captured);
      }, options),
  });

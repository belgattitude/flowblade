import type {
  AbortableOperationOptions,
  DatabaseConnection,
  QueryExecutor,
} from "kysely";

/**
 * An executor for one query, which isn't run when `signal` has aborted while it
 * was waiting for a connection of the pool.
 *
 * Kysely does it since 0.29, but ignores the signal in 0.28: an insert reported
 * as aborted would be run later.
 *
 * @internal
 */
export const skipWhenAborted = (
  executor: QueryExecutor,
  signal: AbortSignal
): QueryExecutor => {
  let isStarted = false;
  return executor.withConnectionProvider({
    /**
     * @throws {unknown} the abort reason, the connection is then given back
     */
    provideConnection: <T>(
      consumer: (connection: DatabaseConnection) => Promise<T>,
      options?: AbortableOperationOptions
    ): Promise<T> =>
      executor.provideConnection(async (connection) => {
        // then Kysely can ask for another connection, to cancel the query
        if (!isStarted) {
          signal.throwIfAborted();
          isStarted = true;
        }
        return await consumer(connection);
      }, options),
  });
};

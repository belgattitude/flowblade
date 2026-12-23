import type { DatabaseConnection, QueryExecutor } from "kysely";

/**
 * An executor for one query, telling when it gets its connection: from the
 * pool, or once the previous query of its transaction has ended.
 *
 * @internal
 */
export const onQueryConnection = (
  executor: QueryExecutor,
  onConnection: () => void
): QueryExecutor => {
  let isStarted = false;
  return executor.withConnectionProvider({
    provideConnection: async <T>(
      consumer: (connection: DatabaseConnection) => Promise<T>,
      options?: Parameters<QueryExecutor["provideConnection"]>[1]
    ): Promise<T> =>
      await executor.provideConnection(async (connection) => {
        // then Kysely can ask for another connection, to cancel the query
        if (!isStarted) {
          isStarted = true;
          onConnection();
        }
        return await consumer(connection);
      }, options),
  });
};

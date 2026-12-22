import type {
  AbortableOperationOptions,
  DatabaseConnection,
  QueryExecutor,
} from "kysely";

type Params = {
  signal: AbortSignal | undefined;
  /** The query has its connection, and runs now. */
  onConnection: () => void;
};

/**
 * An executor for one query, telling when it gets its connection. The query
 * isn't run when `signal` has aborted meanwhile.
 *
 * Kysely does it since 0.29, but ignores the signal in 0.28: an insert reported
 * as aborted would be run later.
 *
 * @internal
 */
export const createQueryExecutor = (
  executor: QueryExecutor,
  { signal, onConnection }: Params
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
          signal?.throwIfAborted();
          isStarted = true;
          onConnection();
        }
        return await consumer(connection);
      }, options),
  });
};

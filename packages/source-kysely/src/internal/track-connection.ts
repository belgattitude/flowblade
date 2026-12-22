import type {
  AbortableOperationOptions,
  DatabaseConnection,
  QueryExecutor,
} from "kysely";

export type TrackedConnection = {
  executor: QueryExecutor;
  /**
   * Settles when the connection of the last query is given back, undefined
   * when it wasn't asked for a connection.
   */
  getReleased: () => Promise<unknown> | undefined;
};

/**
 * An executor for one query of a transaction, telling when its connection is
 * given back: an aborted query is rejected right away, but it can still run on
 * the database.
 *
 * @internal
 */
export const trackConnection = (
  executor: QueryExecutor,
  params?: {
    /** The aborted query can't be cancelled on the database. */
    onCancelRefused?: () => void;
  }
): TrackedConnection => {
  let released: Promise<unknown> | undefined;
  let isHeld = false;
  return {
    executor: executor.withConnectionProvider({
      provideConnection: async <T>(
        consumer: (connection: DatabaseConnection) => Promise<T>,
        options?: AbortableOperationOptions
      ): Promise<T> => {
        if (isHeld && options?.signal === undefined) {
          // Kysely asks for a connection to cancel the running query (ie: MySQL
          // without a `controlConnection`). A transaction only has the one of
          // the query, given back after the cancellation: they would wait for
          // each other forever. The result of a cancellation isn't used.
          params?.onCancelRefused?.();
          return undefined as T;
        }
        const provided = executor.provideConnection(async (connection) => {
          isHeld = true;
          try {
            return await consumer(connection);
          } finally {
            isHeld = false;
          }
        }, options);
        released = provided;
        return await provided;
      },
    }),
    getReleased: () => released,
  };
};

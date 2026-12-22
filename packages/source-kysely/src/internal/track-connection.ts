import type { QueryExecutor } from "kysely";

export type TrackedConnection = {
  executor: QueryExecutor;
  /**
   * Settles when the connection of the last query is given back, undefined
   * when it wasn't asked for a connection.
   */
  getReleased: () => Promise<unknown> | undefined;
};

/**
 * An executor telling when the connection used by a query is given back: an
 * aborted query is rejected right away, but it can still run on the database.
 *
 * @internal
 */
export const trackConnection = (executor: QueryExecutor): TrackedConnection => {
  let released: Promise<unknown> | undefined;
  return {
    executor: executor.withConnectionProvider({
      provideConnection: async (consumer, options) => {
        const provided = executor.provideConnection(consumer, options);
        released = provided;
        return await provided;
      },
    }),
    getReleased: () => released,
  };
};

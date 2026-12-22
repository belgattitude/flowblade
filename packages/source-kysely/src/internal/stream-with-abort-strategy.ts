import type {
  CompiledQuery,
  DatabaseConnection,
  InflightQueryAbortStrategy,
  QueryExecutor,
  QueryResult,
} from "kysely";

type Params = {
  executor: QueryExecutor;
  compiled: CompiledQuery;
  chunkSize: number;
  signal: AbortSignal | undefined;
  strategy: InflightQueryAbortStrategy | undefined;
  /**
   * The query couldn't be cancelled: not supported by the dialect
   * (`error` is undefined), or the cancellation failed.
   */
  onCancelFailed: (error: unknown) => void;
};

/**
 * Killing the session of a stream isn't safe on Postgres: the cursor waits
 * forever for an answer, and the lost connection throws an uncaught error.
 * Cancelling the query is enough to end a stream.
 */
const getAbortHandler = (connection: DatabaseConnection) =>
  connection.cancelQuery?.bind(connection) ??
  connection.killSession?.bind(connection);

type CancelState = {
  /** The query has ended, nothing to cancel anymore. */
  ended: boolean;
  /** Waiting for a connection of the pool to cancel the query. */
  isWaiting: boolean;
};

class QueryEndedError extends Error {
  override readonly name = "QueryEndedError";
}

/**
 * @throws {QueryEndedError} when the query has ended
 */
const assertRunning = (state: CancelState): void => {
  if (state.ended) {
    throw new QueryEndedError("The query has ended");
  }
};

/**
 * `executor.stream()` with the `inflightQueryAbortStrategy` that Kysely only
 * supports in `executeQuery()`: when a stream is aborted, Kysely stops waiting
 * but the query runs on the database until its next chunk.
 *
 * The connection is given back once the cancellation is done, it must not
 * hit the next query of the connection. When the query has ended before the
 * cancellation got a connection, it's given up: it might be waiting for this
 * very connection.
 */
export const streamWithAbortStrategy = ({
  executor,
  compiled,
  chunkSize,
  signal,
  strategy = "ignore query",
  onCancelFailed,
}: Params): AsyncIterableIterator<QueryResult<unknown>> => {
  if (signal === undefined || strategy === "ignore query") {
    return executor.stream(compiled, chunkSize, { signal });
  }

  const cancel = async (
    connection: DatabaseConnection,
    state: CancelState
  ): Promise<void> => {
    const handler = getAbortHandler(connection);
    if (handler === undefined) {
      onCancelFailed(undefined);
      return;
    }
    try {
      await handler(async (consumer) => {
        assertRunning(state);
        state.isWaiting = true;
        return await executor.provideConnection(async (control) => {
          state.isWaiting = false;
          assertRunning(state);
          return await consumer(control);
        });
      });
    } catch (error) {
      if (!(error instanceof QueryEndedError)) {
        onCancelFailed(error);
      }
    }
  };

  return executor
    .withConnectionProvider({
      provideConnection: async (consumer, options) =>
        await executor.provideConnection(async (connection) => {
          // the session id has to be known before the query runs
          await connection.collectSessionInfo?.();
          let cancelling: Promise<void> | undefined;
          const state: CancelState = { ended: false, isWaiting: false };
          const onAbort = () => {
            cancelling = cancel(connection, state);
          };
          signal.addEventListener("abort", onAbort, { once: true });
          try {
            return await consumer(connection);
          } finally {
            signal.removeEventListener("abort", onAbort);
            state.ended = true;
            if (!state.isWaiting) {
              await cancelling;
            }
          }
        }, options),
    })
    .stream(compiled, chunkSize, { signal });
};

import {
  type CompiledQuery,
  createQueryId,
  type DatabaseConnection,
  type InflightQueryAbortStrategy,
  type QueryExecutor,
  type QueryResult,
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
  /** The query has ended before a connection was free to cancel it. */
  onGivenUp?: () => void;
};

/**
 * Time an ended query waits for its cancellation (ie: Postgres can hang while
 * opening the control connection) before giving its connection back.
 */
const CANCEL_WAIT_MS = 1000;

/**
 * Time given to the query to end before cancelling it again. The database
 * ignores a cancellation received while the query isn't running yet: Postgres
 * prepares a cursor and runs it in two steps.
 */
const CANCEL_RETRY_DELAYS_MS = [50, 100, 200, 400, 800, 1600, 3200] as const;

/**
 * `killSession` is only used when asked for, and as a last resort: killing the
 * session of a stream isn't safe on Postgres: the cursor waits
 * forever for an answer, and the lost connection throws an uncaught error.
 * Cancelling the query is enough to end a stream.
 */
const getAbortHandler = (
  connection: DatabaseConnection,
  strategy: InflightQueryAbortStrategy
): DatabaseConnection["cancelQuery"] =>
  connection.cancelQuery?.bind(connection) ??
  (strategy === "kill session"
    ? connection.killSession?.bind(connection)
    : undefined);

const waitAtMost = async (
  promise: Promise<void> | undefined,
  ms: number
): Promise<void> => {
  if (promise === undefined) {
    return;
  }
  const { promise: elapsed, resolve } = Promise.withResolvers<undefined>();
  const timer = setTimeout(resolve, ms, undefined);
  await Promise.race([promise, elapsed]);
  clearTimeout(timer);
};

type CancelState = {
  /** The query has ended, nothing to cancel anymore. */
  ended: boolean;
  whenEnded: Promise<undefined>;
  /** Waiting for rows. Not while the consumer has some: it might never come back. */
  isReading: boolean;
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
  onGivenUp,
}: Params): AsyncIterableIterator<QueryResult<unknown>> => {
  if (signal === undefined || strategy === "ignore query") {
    return executor.stream(compiled, chunkSize, { signal });
  }

  const cancel = async (
    connection: DatabaseConnection,
    state: CancelState
  ): Promise<void> => {
    const handler = getAbortHandler(connection, strategy);
    if (handler === undefined) {
      onCancelFailed(undefined);
      return;
    }
    try {
      for (const delayMs of CANCEL_RETRY_DELAYS_MS) {
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await handler(async (consumer) => {
          assertRunning(state);
          state.isWaiting = true;
          return await executor.provideConnection(async (control) => {
            state.isWaiting = false;
            assertRunning(state);
            return await consumer(control);
          });
        });
        if (
          // refused: a transaction has no other connection
          state.isWaiting ||
          // the session is killed
          connection.cancelQuery === undefined
        ) {
          return;
        }
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await waitAtMost(state.whenEnded, delayMs);
        if (state.ended || !state.isReading) {
          return;
        }
      }
      onCancelFailed(new Error("the query is still running"));
    } catch (error) {
      if (error instanceof QueryEndedError) {
        onGivenUp?.();
      } else {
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
          const { promise: whenEnded, resolve: end } =
            Promise.withResolvers<undefined>();
          const state: CancelState = {
            ended: false,
            whenEnded,
            isReading: false,
            isWaiting: false,
          };
          const onAbort = () => {
            cancelling = cancel(connection, state);
          };
          signal.addEventListener("abort", onAbort, { once: true });
          try {
            return await consumer({
              executeQuery: async (query, queryOptions) =>
                await connection.executeQuery(query, queryOptions),
              async *streamQuery(query, size, queryOptions) {
                try {
                  state.isReading = true;
                  for await (const result of connection.streamQuery<never>(
                    // Kysely cancels the query with this id: running the same
                    // builder again must not be hit by a late cancellation
                    { ...query, queryId: createQueryId() },
                    size,
                    queryOptions
                  )) {
                    state.isReading = false;
                    yield result;
                    state.isReading = true;
                  }
                } catch (error) {
                  // The query failed as it was cancelled: nobody waits for it
                  // anymore, Kysely would print the error on the console
                  if (cancelling === undefined) {
                    throw error;
                  }
                }
              },
            });
          } finally {
            signal.removeEventListener("abort", onAbort);
            state.ended = true;
            end(undefined);
            if (!state.isWaiting) {
              await waitAtMost(cancelling, CANCEL_WAIT_MS);
            }
          }
        }, options),
    })
    .stream(compiled, chunkSize, { signal });
};

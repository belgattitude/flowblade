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

const getAbortHandler = (
  connection: DatabaseConnection,
  strategy: Exclude<InflightQueryAbortStrategy, "ignore query">
) =>
  strategy === "cancel query"
    ? connection.cancelQuery?.bind(connection)
    : connection.killSession?.bind(connection);

/**
 * `executor.stream()` with the `inflightQueryAbortStrategy` that Kysely only
 * supports in `executeQuery()`: when a stream is aborted, Kysely stops waiting
 * but the query runs on the database until its next chunk.
 *
 * The connection is given back once the cancellation is done, it must not
 * hit the next query of the connection.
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

  const cancel = async (connection: DatabaseConnection): Promise<void> => {
    const handler = getAbortHandler(connection, strategy);
    if (handler === undefined) {
      onCancelFailed(undefined);
      return;
    }
    try {
      await handler(
        async (consumer) => await executor.provideConnection(consumer)
      );
    } catch (error) {
      onCancelFailed(error);
    }
  };

  return executor
    .withConnectionProvider({
      provideConnection: async (consumer, options) =>
        await executor.provideConnection(async (connection) => {
          // the session id has to be known before the query runs
          await connection.collectSessionInfo?.();
          let cancelling: Promise<void> | undefined;
          const onAbort = () => {
            cancelling = cancel(connection);
          };
          signal.addEventListener("abort", onAbort, { once: true });
          try {
            return await consumer(connection);
          } finally {
            signal.removeEventListener("abort", onAbort);
            await cancelling;
          }
        }, options),
    })
    .stream(compiled, chunkSize, { signal });
};

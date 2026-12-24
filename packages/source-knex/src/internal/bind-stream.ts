import type { Duplex, Readable } from "node:stream";

type StreamClient<TConnection> = {
  stream: (
    connection: TConnection,
    compiled: unknown,
    stream: Duplex,
    options?: unknown
  ) => Promise<unknown>;
  releaseConnection: (connection: TConnection) => Promise<unknown>;
};

/** A query that Knex has just sent. */
export type StartedStream<TConnection> = {
  connection: TConnection;
  /** The stream given to the consumer. */
  stream: Duplex;
  /** The one of the driver, undefined when it has none (ie: SQL Server). */
  source: Readable | undefined;
  /** What Knex waits for, before giving the connection back. */
  running: Promise<unknown>;
};

/**
 * End the query if it still runs. Called when the stream is closed, or when
 * the query has ended by itself. It must not reject.
 */
export type EndQuery = () => Promise<void>;

/**
 * When a stream is closed before its end (aborted, or left early), Knex gives
 * the connection back while its query still runs, and sometimes twice. The next
 * query of the connection has to wait for it, maybe forever.
 *
 * The returned query ends first, then gives its connection back, once. It
 * inherits from `query`, which isn't modified.
 *
 * @internal
 */
export const bindStream = <TQuery extends object, TConnection>(
  query: TQuery,
  onStarted: (started: StartedStream<TConnection>) => EndQuery
): {
  query: TQuery;
  endQuery: EndQuery;
} => {
  const { client } = query as unknown as { client: StreamClient<TConnection> };
  let onEnd: EndQuery | undefined;
  let ended: Promise<void> | undefined;
  let released: Promise<void> | undefined;

  const endQuery = async () => {
    ended ??= onEnd?.();
    await ended;
  };

  const streamClient = Object.assign(
    Object.create(client) as StreamClient<TConnection>,
    {
      stream: async (
        connection: TConnection,
        compiled: unknown,
        stream: Duplex,
        options?: unknown
      ) => {
        let source: Readable | undefined;
        stream.once("pipe", (piped: Readable) => {
          source = piped;
        });
        const running = client.stream(connection, compiled, stream, options);
        onEnd = onStarted({ connection, stream, source, running });
        return await running;
      },
      releaseConnection: async (connection: TConnection) => {
        released ??= (async () => {
          await endQuery();
          await client.releaseConnection(connection);
        })();
        await released;
      },
    }
  );
  return {
    query: Object.assign(Object.create(query) as TQuery, {
      client: streamClient,
    }),
    endQuery,
  };
};

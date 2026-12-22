type Connection = { request?: unknown; cancel: () => boolean };

type StreamClient = {
  stream: (connection: Connection, ...args: unknown[]) => Promise<unknown>;
  releaseConnection: (connection: Connection) => Promise<unknown>;
};

/**
 * SQL Server runs one request at a time on a connection. When a stream is
 * closed before its end (aborted, or left early), Knex gives the connection
 * back while the request still runs, and again once it ends. The next query of
 * the connection waits in a queue of Knex, maybe forever.
 *
 * The returned query cancels its request and gives the connection back once,
 * after it has ended. It inherits from `query`, which isn't modified.
 *
 * @internal
 */
export const bindSqlServerStream = <TQuery extends object>(
  query: TQuery
): {
  query: TQuery;
  /** Cancel the request when it still runs, and wait for its end. */
  endRequest: () => Promise<void>;
} => {
  const { client } = query as unknown as { client: StreamClient };
  let endRequest: (() => Promise<void>) | undefined;
  let released: Promise<void> | undefined;

  const streamClient = Object.assign(Object.create(client) as StreamClient, {
    stream: async (connection: Connection, ...args: unknown[]) => {
      const running = client.stream(connection, ...args);
      const { request } = connection;
      endRequest = async () => {
        // not the one of another query
        if (connection.request === request) {
          connection.cancel();
        }
        // its error is the one of the stream
        await Promise.allSettled([running]);
      };
      return await running;
    },
    releaseConnection: async (connection: Connection) => {
      released ??= (async () => {
        await endRequest?.();
        await client.releaseConnection(connection);
      })();
      await released;
    },
  });
  return {
    query: Object.assign(Object.create(query) as TQuery, {
      client: streamClient,
    }),
    endRequest: async () => {
      await endRequest?.();
    },
  };
};

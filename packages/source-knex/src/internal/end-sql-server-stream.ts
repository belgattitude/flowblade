import type { EndQuery, StartedStream } from "./bind-stream.ts";

type SqlServerRequest = {
  on: (event: "row", listener: () => void) => unknown;
  pause: () => void;
  resume: () => void;
};

export type SqlServerConnection = {
  request?: SqlServerRequest | undefined;
  cancel: () => boolean;
};

/**
 * SQL Server runs one request at a time on a connection: it's cancelled when the
 * stream is closed before its end.
 *
 * Knex writes the rows without looking at the consumer, so all of them could end
 * up in memory: the request is paused while the stream is full.
 *
 * @internal
 */
export const endSqlServerStream = ({
  connection,
  stream,
  running,
}: StartedStream<SqlServerConnection>): EndQuery => {
  const { request } = connection;
  request?.on("row", () => {
    if (stream.writableNeedDrain) {
      request.pause();
    }
  });
  stream.on("drain", () => {
    request?.resume();
  });
  return async () => {
    // not the one of another query
    if (connection.request === request) {
      connection.cancel();
    }
    // its error is the one of the stream
    await Promise.allSettled([running]);
  };
};

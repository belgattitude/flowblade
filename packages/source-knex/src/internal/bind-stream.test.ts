import { PassThrough, Readable } from "node:stream";

import { describe, expect, it, vi } from "vitest";

import { bindStream, type StartedStream } from "./bind-stream.ts";

type Connection = { id: number };

const createQuery = () => {
  const events: string[] = [];
  const source = Readable.from([{ id: 1 }]);
  const running = Promise.withResolvers<undefined>();
  const client = {
    stream: async (
      _connection: Connection,
      _compiled: unknown,
      stream: PassThrough
    ) => {
      source.pipe(stream);
      return await running.promise;
    },
    releaseConnection: async (_connection: Connection) => {
      events.push("release");
      await Promise.resolve();
    },
  };
  return { query: { client }, client, events, running, source };
};

describe(bindStream, () => {
  const connection: Connection = { id: 1 };

  it("should end the query, then release the connection once", async () => {
    const { query, client, events, running, source } = createQuery();
    const ended = Promise.withResolvers<undefined>();
    const onStarted = vi.fn<
      (started: StartedStream<Connection>) => () => Promise<void>
    >(() => async () => {
      events.push("end");
      await ended.promise;
    });
    const { query: bound } = bindStream(query, onStarted);
    const stream = new PassThrough({ objectMode: true });
    const streaming = bound.client.stream(connection, {}, stream);
    const released = Promise.all([
      bound.client.releaseConnection(connection),
      bound.client.releaseConnection(connection),
    ]);
    await Promise.resolve();

    expect(events).toStrictEqual(["end"]);

    ended.resolve(undefined);
    running.resolve(undefined);
    await Promise.all([released, streaming]);

    expect(events).toStrictEqual(["end", "release"]);
    expect(onStarted).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ connection, stream, source })
    );
    expect(query.client).toBe(client);
  });

  it("should release the connection of a query that didn't start", async () => {
    const { query, events } = createQuery();
    const { query: bound, endQuery } = bindStream(query, () => async () => {
      events.push("end");
      await Promise.resolve();
    });
    await endQuery();
    await bound.client.releaseConnection(connection);

    expect(events).toStrictEqual(["release"]);
  });
});

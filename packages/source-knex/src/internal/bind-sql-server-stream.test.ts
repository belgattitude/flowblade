import { describe, expect, it, vi } from "vitest";

import { bindSqlServerStream } from "./bind-sql-server-stream.ts";

const createQuery = () => {
  const events: string[] = [];
  const ended = Promise.withResolvers<undefined>();
  const connection: { request?: unknown; cancel: () => boolean } = {
    cancel: () => {
      events.push("cancel");
      connection.request = undefined;
      ended.reject(new Error("Canceled."));
      return true;
    },
  };
  const client = {
    stream: async () => {
      connection.request = {};
      await ended.promise;
    },
    releaseConnection: vi.fn<() => Promise<void>>(async () => {
      events.push("release");
      await Promise.resolve();
    }),
  };
  return { query: { client }, client, connection, ended, events };
};

describe(bindSqlServerStream, () => {
  it("should cancel a running request, then release the connection once", async () => {
    const { query, client, connection, events } = createQuery();
    const { query: bound } = bindSqlServerStream(query);
    const running = bound.client.stream(...([connection] as unknown as []));
    const release = () =>
      bound.client.releaseConnection(...([connection] as unknown as []));

    await Promise.all([
      release(),
      release(),
      expect(running).rejects.toThrow("Canceled."),
    ]);

    expect(events).toStrictEqual(["cancel", "release"]);
    expect(query.client).toBe(client);
  });

  it("should not cancel another request of the connection", async () => {
    const { query, connection, ended, events } = createQuery();
    const { query: bound, endRequest } = bindSqlServerStream(query);
    const running = bound.client.stream(...([connection] as unknown as []));
    connection.request = { of: "the next query" };
    ended.resolve(undefined);
    await running;
    await endRequest();

    expect(events).toStrictEqual([]);
  });
});

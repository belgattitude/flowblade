import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

import { describe, expect, it, vi } from "vitest";

import {
  endSqlServerStream,
  type SqlServerConnection,
} from "./end-sql-server-stream.ts";

const createStarted = () => {
  const running = Promise.withResolvers<undefined>();
  // oxlint-disable-next-line unicorn/prefer-event-target -- like the driver
  const events = new EventEmitter();
  const request = Object.assign(events, {
    pause: vi.fn<() => void>(),
    resume: vi.fn<() => void>(),
  });
  const connection = {
    request: request as SqlServerConnection["request"],
    cancel: vi.fn<() => boolean>(() => {
      running.reject(new Error("Canceled."));
      return true;
    }),
  };
  const stream = new PassThrough({ objectMode: true, highWaterMark: 2 });
  /** Like Knex does */
  const receive = (row: object) => {
    stream.write(row);
    request.emit("row", row);
  };
  return { connection, receive, request, running, stream };
};

describe(endSqlServerStream, () => {
  it("should cancel a running request and wait for its end", async () => {
    const { connection, running, stream } = createStarted();
    const endQuery = endSqlServerStream({
      connection,
      stream,
      source: undefined,
      running: running.promise,
    });

    await expect(endQuery()).resolves.toBeUndefined();
    expect(connection.cancel).toHaveBeenCalledOnce();
  });

  it("should not cancel another request of the connection", async () => {
    const { connection, running, stream } = createStarted();
    const endQuery = endSqlServerStream({
      connection,
      stream,
      source: undefined,
      running: running.promise,
    });
    connection.request = undefined;
    running.resolve(undefined);
    await endQuery();

    expect(connection.cancel).not.toHaveBeenCalled();
  });

  it("should pause the request while the stream is full", async () => {
    const { connection, receive, request, running, stream } = createStarted();
    endSqlServerStream({
      connection,
      stream,
      source: undefined,
      running: running.promise,
    });
    receive({ id: 1 });

    expect(request.pause).not.toHaveBeenCalled();

    for (let id = 2; id <= 6; id++) {
      receive({ id });
    }

    expect(request.pause.mock.calls.length).toBeGreaterThan(0);
    expect(request.resume).not.toHaveBeenCalled();

    request.resume.mockImplementationOnce(() => {
      stream.end();
    });
    const rows = await Array.fromAsync(stream);

    expect(request.resume).toHaveBeenCalledOnce();
    expect(rows).toHaveLength(6);
  });
});

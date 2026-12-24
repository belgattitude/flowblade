import { EventEmitter, once } from "node:events";
import { PassThrough, Readable } from "node:stream";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type CancellableConnection,
  endCancellableStream,
} from "./end-cancellable-stream.ts";

const row = { id: 1 };

type Params = Parameters<typeof endCancellableStream>[0];

/**
 * A query running until `endQuery()`: only then, Postgres closes its cursor, and
 * MySQL answers to a ping.
 */
const createStarted = (params?: Partial<Params>) => {
  const source = new Readable({ objectMode: true, read: () => {} });
  const answers: (() => void)[] = [];
  let hasEnded = false;
  const endQuery = () => {
    hasEnded = true;
    source.destroy();
    for (const answer of answers) {
      answer();
    }
  };
  // oxlint-disable-next-line unicorn/prefer-event-target -- like the drivers
  const events = new EventEmitter();
  const connection: CancellableConnection & EventEmitter = Object.assign(
    events,
    {
      ping: (answer: () => void) => {
        if (hasEnded) {
          answer();
        } else {
          answers.push(answer);
        }
      },
    }
  );
  // the one of Knex
  connection.on("error", (error) => {
    connection.__knex__disposed = error;
  });
  const stream = new PassThrough({ objectMode: true });
  stream.on("error", () => undefined);
  source.pipe(stream);
  const cancelQuery = vi.fn<Params["cancelQuery"]>(async () => {
    endQuery();
    await Promise.resolve();
  });
  const onCancelFailed = vi.fn<Params["onCancelFailed"]>();
  const end = endCancellableStream({
    database: "postgres",
    mode: "cancel",
    cancelQuery,
    onCancelFailed,
    ...params,
  })({ connection, stream, source, running: Promise.resolve() });

  return {
    cancelQuery,
    connection,
    endQuery,
    onCancelFailed,
    source,
    stream,
    /** Close the stream like Knex does, `isReleased()` tells when the query has ended. */
    close: () => {
      let isReleased = false;
      const release = async () => {
        await end();
        isReleased = true;
      };
      const released = release();
      stream.destroy();
      if (params?.database === "mysql") {
        // its stream doesn't wait for the query
        source.destroy();
      }
      return { released, isReleased: () => isReleased };
    },
  };
};

describe(endCancellableStream, () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe.each(["postgres", "mysql"] as const)("%s", (database) => {
    it("should cancel a query that still runs", async () => {
      const { cancelQuery, close, connection, onCancelFailed } = createStarted({
        database,
      });
      const { released, isReleased } = close();
      await vi.advanceTimersByTimeAsync(99);

      expect(cancelQuery).not.toHaveBeenCalled();
      expect(isReleased()).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      await released;

      expect(cancelQuery).toHaveBeenCalledExactlyOnceWith(connection);
      expect(onCancelFailed).not.toHaveBeenCalled();
      expect(connection.__knex__disposed).toBeUndefined();
      expect(connection.listenerCount("error")).toBe(1);
      expect(connection.listenerCount("end")).toBe(0);
    });

    it("should not cancel a query that ends by itself", async () => {
      const { cancelQuery, close, endQuery } = createStarted({ database });
      const { released } = close();
      endQuery();
      await released;
      await vi.runAllTimersAsync();

      expect(cancelQuery).not.toHaveBeenCalled();
    });

    it("should not wait when all the rows are read", async () => {
      const { cancelQuery, close, source, stream } = createStarted({
        database,
      });
      source.push(null);
      await Array.fromAsync(stream);
      await close().released;

      expect(cancelQuery).not.toHaveBeenCalled();
    });

    it("should cancel again when the database ignores it", async () => {
      const cancelQuery = vi.fn<Params["cancelQuery"]>(
        async () => await Promise.resolve()
      );
      const { close, endQuery, onCancelFailed } = createStarted({
        cancelQuery,
        database,
      });
      const { released, isReleased } = close();
      await vi.advanceTimersByTimeAsync(200);

      expect(cancelQuery).toHaveBeenCalledTimes(2);
      expect(isReleased()).toBe(false);

      await vi.advanceTimersByTimeAsync(10_000);

      expect(cancelQuery).toHaveBeenCalledTimes(7);
      expect(onCancelFailed).toHaveBeenCalledExactlyOnceWith(
        new Error("the query is still running")
      );
      expect(isReleased()).toBe(false);

      endQuery();
      await released;
    });

    it("should wait for the end of a query that can't be cancelled", async () => {
      const denied = new Error("denied");
      const cancelQuery = vi.fn<Params["cancelQuery"]>(async () => {
        await Promise.reject(denied);
      });
      const { close, connection, endQuery, onCancelFailed } = createStarted({
        cancelQuery,
        database,
      });
      const { released, isReleased } = close();
      await vi.advanceTimersByTimeAsync(10_000);

      expect(cancelQuery).toHaveBeenCalledOnce();
      expect(onCancelFailed).toHaveBeenCalledExactlyOnceWith(denied);
      expect(isReleased()).toBe(false);

      endQuery();
      await released;

      expect(connection.__knex__disposed).toBeUndefined();
    });

    it("should not give the connection back during a cancellation", async () => {
      const cancelled = Promise.withResolvers<undefined>();
      const { close, connection, endQuery } = createStarted({
        cancelQuery: async () => await cancelled.promise,
        database,
      });
      const { released, isReleased } = close();
      await vi.advanceTimersByTimeAsync(100);
      endQuery();
      await vi.advanceTimersByTimeAsync(900);

      expect(isReleased()).toBe(false);

      cancelled.resolve(undefined);
      await released;

      expect(connection.__knex__disposed).toBeUndefined();
    });

    it("should replace the connection when the cancellation takes too long", async () => {
      const { close, connection, endQuery } = createStarted({
        cancelQuery: async () => await Promise.withResolvers<never>().promise,
        database,
      });
      const { released } = close();
      await vi.advanceTimersByTimeAsync(100);
      endQuery();
      await vi.advanceTimersByTimeAsync(1000);
      await released;

      expect(connection.__knex__disposed).toBeInstanceOf(Error);
    });

    it("should replace the connection when the query can't be cancelled", async () => {
      const { cancelQuery, close, connection } = createStarted({
        database,
        mode: "replace",
      });
      const { released } = close();
      await vi.advanceTimersByTimeAsync(100);
      await released;

      expect(cancelQuery).not.toHaveBeenCalled();
      expect(connection.__knex__disposed).toBeInstanceOf(Error);
    });

    it("should leave the query of a transaction", async () => {
      const { cancelQuery, close, connection } = createStarted({
        database,
        mode: undefined,
      });
      await close().released;
      await vi.runAllTimersAsync();

      expect(cancelQuery).not.toHaveBeenCalled();
      expect(connection.__knex__disposed).toBeUndefined();
    });

    it.each([
      ["error", new Error("terminated"), "terminated"],
      ["end", undefined, "The connection was lost"],
    ])(
      "should stop the stream when the connection is lost (%s)",
      async (event, error, message) => {
        const { cancelQuery, close, connection, stream } = createStarted({
          database,
        });
        const rows = Array.fromAsync(stream);
        connection.emit(event, error);

        await expect(rows).rejects.toThrow(message);

        await close().released;

        expect(cancelQuery).not.toHaveBeenCalled();
        expect(connection.__knex__disposed).toMatchObject({ message });
      }
    );
  });

  it("should keep the rows already read when the connection is lost", async () => {
    const { connection, source, stream } = createStarted({ database: "mysql" });
    source.push(row);
    const ended = once(source, "end");
    source.push(null);
    await ended;
    connection.emit("end");

    await expect(Array.fromAsync(stream)).resolves.toStrictEqual([row]);
    expect(connection.__knex__disposed).toBeInstanceOf(Error);
  });

  it("should keep the connection of a query killed on MySQL", async () => {
    const { close, connection } = createStarted({ database: "mysql" });
    const { released } = close();
    connection.emit(
      "error",
      Object.assign(new Error("Query execution was interrupted"), {
        errno: 1317,
      })
    );
    await vi.advanceTimersByTimeAsync(100);
    await released;

    expect(connection.__knex__disposed).toBeUndefined();
  });
});

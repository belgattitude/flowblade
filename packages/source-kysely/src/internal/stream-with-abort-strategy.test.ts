import { setTimeout as sleep } from "node:timers/promises";

import {
  type DatabaseConnection,
  type Driver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  sql,
} from "kysely";
import { describe, expect, it, vi } from "vitest";

import { iterateUntilAborted } from "./abortable.ts";
import { streamWithAbortStrategy } from "./stream-with-abort-strategy.ts";

/**
 * Kysely on a driver whose stream gives a row, then waits to be cancelled (or
 * for `finish()`).
 */
const createFakeDb = (options?: {
  /** `undefined` when the dialect doesn't support it. */
  cancel?: DatabaseConnection["cancelQuery"] | undefined;
  kill?: DatabaseConnection["killSession"];
  poolSize?: number;
  /** Makes the cancelled query fail, like the real drivers. */
  cancelledError?: Error;
  /** The id Kysely compares before cancelling a query. */
  onQueryId?: (queryId: string) => void;
}) => {
  let free = options?.poolSize ?? Infinity;
  const waiting: (() => void)[] = [];
  const events: string[] = [];
  const running = Promise.withResolvers<undefined>();
  const cancelRunning = async () => {
    events.push("cancel");
    running.resolve(undefined);
    await sleep(20);
    events.push("cancelled");
  };
  const cancelQuery =
    options !== undefined && "cancel" in options
      ? options.cancel
      : cancelRunning;
  const connection: DatabaseConnection = {
    collectSessionInfo: async () => {
      events.push("collect");
      await Promise.resolve();
    },
    executeQuery: () => Promise.resolve({ rows: [] }),
    async *streamQuery(query) {
      events.push("query");
      options?.onQueryId?.(query.queryId.queryId);
      yield { rows: [{ id: 1 }] as never[] };
      await running.promise;
      if (options?.cancelledError !== undefined) {
        throw options.cancelledError;
      }
    },
    ...(cancelQuery === undefined ? {} : { cancelQuery }),
    ...(options?.kill === undefined ? {} : { killSession: options.kill }),
  };
  const driver: Driver = {
    init: () => Promise.resolve(),
    acquireConnection: async () => {
      if (free === 0) {
        const { promise, resolve } = Promise.withResolvers<undefined>();
        waiting.push(() => {
          resolve(undefined);
        });
        await promise;
      }
      free--;
      return connection;
    },
    beginTransaction: () => Promise.resolve(),
    commitTransaction: () => Promise.resolve(),
    rollbackTransaction: () => Promise.resolve(),
    releaseConnection: async () => {
      events.push("release");
      free++;
      waiting.shift()?.();
      await Promise.resolve();
    },
    destroy: () => Promise.resolve(),
  };
  const db = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (kysely) => new PostgresIntrospector(kysely),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
  return {
    db,
    events,
    finish: () => {
      running.resolve(undefined);
    },
    compiled: sql`SELECT 1`.compile(db),
  };
};

type FakeDb = ReturnType<typeof createFakeDb>;

const streamAndAbort = async (
  { db, compiled }: FakeDb,
  strategy: "cancel query" | "kill session" | "ignore query" | undefined
) => {
  const controller = new AbortController();
  const reason = new Error("stop");
  const onCancelFailed = vi.fn<(error: unknown) => void>();
  const onGivenUp = vi.fn<() => void>();
  // Kysely 0.28 doesn't stop waiting by itself, the datasource does it
  const stream = iterateUntilAborted(
    streamWithAbortStrategy({
      executor: db.getExecutor(),
      compiled,
      chunkSize: 1,
      signal: controller.signal,
      strategy,
      onCancelFailed,
      onGivenUp,
    }),
    controller.signal
  );
  await stream.next();
  const next = stream.next();
  controller.abort(reason);

  await expect(next).rejects.toBe(reason);

  return { onCancelFailed, onGivenUp };
};

describe(streamWithAbortStrategy, () => {
  it("should cancel the running query, then release the connection", async () => {
    const fake = createFakeDb();

    const { onCancelFailed } = await streamAndAbort(fake, "cancel query");
    await vi.waitFor(() => {
      expect(fake.events).toContain("release");
    });

    // released after the cancellation: it can't hit the next query
    expect(fake.events).toStrictEqual([
      "collect",
      "query",
      "cancel",
      "cancelled",
      "release",
    ]);
    expect(onCancelFailed).not.toHaveBeenCalled();
  });

  it.each(["ignore query", undefined] as const)(
    "should not cancel the query with the strategy %s",
    async (strategy) => {
      const fake = createFakeDb();

      await streamAndAbort(fake, strategy);

      expect(fake.events).toStrictEqual(["query"]);

      fake.finish();
      await vi.waitFor(() => {
        expect(fake.events).toStrictEqual(["query", "release"]);
      });
    }
  );

  it("should report an unsupported strategy and still abort", async () => {
    const fake = createFakeDb({ cancel: undefined });

    const { onCancelFailed } = await streamAndAbort(fake, "cancel query");

    expect(onCancelFailed).toHaveBeenCalledExactlyOnceWith(undefined);

    fake.finish();
  });

  it("should report a failed cancellation and still release the connection", async () => {
    const error = new Error("no control connection");
    const fake = createFakeDb({ cancel: () => Promise.reject(error) });

    const { onCancelFailed } = await streamAndAbort(fake, "cancel query");
    fake.finish();
    await vi.waitFor(() => {
      expect(fake.events).toContain("release");
    });

    expect(onCancelFailed).toHaveBeenCalledExactlyOnceWith(error);
  });

  it("should cancel again a query that wasn't running yet", async () => {
    const cancel = vi.fn<() => Promise<void>>();
    const fake = createFakeDb({ cancel });
    cancel.mockImplementation(async () => {
      if (cancel.mock.calls.length === 3) {
        fake.finish();
      }
    });

    const { onCancelFailed } = await streamAndAbort(fake, "cancel query");
    await vi.waitFor(() => {
      expect(fake.events).toContain("release");
    });
    // time for another one, if it didn't stop
    await sleep(300);

    expect(cancel).toHaveBeenCalledTimes(3);
    expect(onCancelFailed).not.toHaveBeenCalled();
  });

  it("should report a query still running after several cancellations", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout"],
      shouldAdvanceTime: true,
    });
    try {
      const cancel = vi.fn<() => Promise<void>>(() => Promise.resolve());
      const fake = createFakeDb({ cancel });

      const { onCancelFailed } = await streamAndAbort(fake, "cancel query");
      await vi.advanceTimersByTimeAsync(60_000);

      expect(cancel).toHaveBeenCalledTimes(7);
      expect(onCancelFailed).toHaveBeenCalledExactlyOnceWith(
        new Error("the query is still running")
      );

      fake.finish();
    } finally {
      vi.useRealTimers();
    }
  });

  it("should cancel once a stream left unread", async () => {
    const cancel = vi.fn<() => Promise<void>>(() => Promise.resolve());
    const fake = createFakeDb({ cancel });
    const controller = new AbortController();
    const stream = streamWithAbortStrategy({
      executor: fake.db.getExecutor(),
      compiled: fake.compiled,
      chunkSize: 1,
      signal: controller.signal,
      strategy: "cancel query",
      onCancelFailed: vi.fn<(error: unknown) => void>(),
    });
    await stream.next();
    controller.abort();
    await sleep(300);

    expect(cancel).toHaveBeenCalledOnce();

    await stream.return?.();
    await vi.waitFor(() => {
      expect(fake.events).toContain("release");
    });
  });

  it("should not wait forever for a control connection of the same pool", async () => {
    const sent = vi.fn<() => void>();
    // like MySQL: cancels with another connection of the pool, which has one
    const fake = createFakeDb({
      cancel: async (provideConnection) => {
        await provideConnection(async () => {
          sent();
          await Promise.resolve();
        });
      },
      poolSize: 1,
    });

    const { onCancelFailed, onGivenUp } = await streamAndAbort(
      fake,
      "cancel query"
    );
    fake.finish();
    await vi.waitFor(() => {
      expect(fake.events).toContain("release");
    });
    // the pool is usable
    await sql`SELECT 1`.execute(fake.db);

    // too late: it would cancel the query of someone else
    expect(sent).not.toHaveBeenCalled();
    expect(onCancelFailed).not.toHaveBeenCalled();
    expect(onGivenUp).toHaveBeenCalledOnce();
  });

  it("should not wait forever for a control connection that hangs", async () => {
    const fake = createFakeDb({
      cancel: () => Promise.withResolvers<never>().promise,
    });

    await streamAndAbort(fake, "cancel query");
    fake.finish();

    await vi.waitFor(
      () => {
        expect(fake.events).toContain("release");
      },
      { timeout: 4000 }
    );
  });

  it("should not share the id of a query with its next runs", async () => {
    const ids = new Set<string>();
    const fake = createFakeDb({
      onQueryId: (id) => {
        ids.add(id);
      },
    });
    fake.finish();

    // a late cancellation of the first run would hit the second one
    await streamAndAbort(fake, "cancel query");
    await streamAndAbort(fake, "cancel query");

    expect(ids.size).toBe(2);
  });

  it("should only kill the session when asked for", async () => {
    const kill = vi.fn<() => Promise<void>>(() => Promise.resolve());
    const fake = createFakeDb({ cancel: undefined, kill });

    const { onCancelFailed } = await streamAndAbort(fake, "cancel query");

    expect(kill).not.toHaveBeenCalled();
    expect(onCancelFailed).toHaveBeenCalledExactlyOnceWith(undefined);

    fake.finish();
    const other = createFakeDb({ cancel: undefined, kill });
    await streamAndAbort(other, "kill session");

    expect(kill).toHaveBeenCalledOnce();

    other.finish();
  });

  it("should not print the error of the cancelled query", async () => {
    const print = vi.spyOn(console, "error").mockReturnValue(undefined);
    const fake = createFakeDb({ cancelledError: new Error("cancelled") });

    await streamAndAbort(fake, "cancel query");
    await vi.waitFor(() => {
      expect(fake.events).toContain("release");
    });
    const printed = print.mock.calls;
    print.mockRestore();

    expect(printed).toStrictEqual([]);
  });

  it("should prefer to cancel the query over killing the session", async () => {
    const kill = vi.fn<() => Promise<void>>();
    const fake = createFakeDb({ kill });

    await streamAndAbort(fake, "kill session");
    await vi.waitFor(() => {
      expect(fake.events).toContain("release");
    });

    expect(fake.events).toContain("cancel");
    expect(kill).not.toHaveBeenCalled();
  });

  it("should not cancel a stream that ended before the abort", async () => {
    const fake = createFakeDb();
    fake.finish();
    const controller = new AbortController();
    const rows = await Array.fromAsync(
      streamWithAbortStrategy({
        executor: fake.db.getExecutor(),
        compiled: fake.compiled,
        chunkSize: 1,
        signal: controller.signal,
        strategy: "cancel query",
        onCancelFailed: vi.fn<(error: unknown) => void>(),
      })
    );
    controller.abort();

    expect(rows).toHaveLength(1);
    expect(fake.events).not.toContain("cancel");
  });
});

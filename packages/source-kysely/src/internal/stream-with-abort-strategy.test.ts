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

import { streamWithAbortStrategy } from "./stream-with-abort-strategy.ts";

/**
 * Kysely on a driver whose stream gives a row, then waits to be cancelled (or
 * for `finish()`).
 */
const createFakeDb = (options?: {
  /** `undefined` when the dialect doesn't support it. */
  cancel: DatabaseConnection["cancelQuery"] | undefined;
}) => {
  const events: string[] = [];
  const running = Promise.withResolvers<undefined>();
  const cancelRunning = async () => {
    events.push("cancel");
    running.resolve(undefined);
    await sleep(20);
    events.push("cancelled");
  };
  const cancelQuery = options === undefined ? cancelRunning : options.cancel;
  const connection: DatabaseConnection = {
    collectSessionInfo: async () => {
      events.push("collect");
      await Promise.resolve();
    },
    executeQuery: () => Promise.resolve({ rows: [] }),
    async *streamQuery() {
      events.push("query");
      yield { rows: [{ id: 1 }] as never[] };
      await running.promise;
    },
    ...(cancelQuery === undefined ? {} : { cancelQuery }),
  };
  const driver: Driver = {
    init: () => Promise.resolve(),
    acquireConnection: () => Promise.resolve(connection),
    beginTransaction: () => Promise.resolve(),
    commitTransaction: () => Promise.resolve(),
    rollbackTransaction: () => Promise.resolve(),
    releaseConnection: async () => {
      events.push("release");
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
  const stream = streamWithAbortStrategy({
    executor: db.getExecutor(),
    compiled,
    chunkSize: 1,
    signal: controller.signal,
    strategy,
    onCancelFailed,
  });
  await stream.next();
  const next = stream.next();
  controller.abort(reason);

  await expect(next).rejects.toBe(reason);

  return { onCancelFailed };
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

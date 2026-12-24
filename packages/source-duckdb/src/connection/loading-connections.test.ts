import { setTimeout as sleep } from "node:timers/promises";

import { DuckDBInstance } from "@duckdb/node-api";
import { it as base, describe, expect, vi } from "vitest";

import {
  DuckdbConnectionManager,
  type DuckdbConnectionManagerParams,
  DuckdbManagerClosedError,
  DuckdbQueueFullError,
} from "../connection-manager.ts";
import {
  DuckdbDatasource,
  type DuckdbPriority,
  getConnectionLifecycle,
  sql,
} from "../index.ts";

const it = base.extend<{
  createManager: (
    params?: Omit<DuckdbConnectionManagerParams, "instance">
  ) => DuckdbConnectionManager;
}>({
  // eslint-disable-next-line no-empty-pattern
  createManager: async ({}, use) => {
    const instance = await DuckDBInstance.create();
    const managers: DuckdbConnectionManager[] = [];
    await use((params) => {
      const manager = new DuckdbConnectionManager({ instance, ...params });
      managers.push(manager);
      return manager;
    });
    await Promise.all(
      managers.map((manager) => manager.close({ gracePeriodMs: 50 }))
    );
    instance.closeSync();
  },
});

/** A connection that waits for something else than DuckDB first. */
const acquireLoading = async (
  manager: DuckdbConnectionManager,
  priority?: DuckdbPriority
) => {
  const lease = await manager.acquire({ isLoading: true, priority });
  const { takeTurn } = getConnectionLifecycle(lease.connection);
  if (takeTurn === undefined) {
    throw new Error("Expected a loading connection");
  }
  return { ...lease, takeTurn };
};

describe("loading connections of a DuckdbConnectionManager", () => {
  it("aren't one of the maxConnections before their turn", async ({
    createManager,
  }) => {
    const manager = createManager({ maxConnections: 1 });
    const querying = await manager.acquire();
    const loading = await acquireLoading(manager);

    expect(manager.getStats()).toStrictEqual({
      active: 1,
      waiting: 0,
      maxConnections: 1,
      loading: 1,
      maxLoadingConnections: 16,
    });

    // they can write their rows meanwhile
    await loading.connection.run("CREATE TABLE loaded AS SELECT 1 AS id");
    const turn = loading.takeTurn(undefined);
    await sleep(10);

    // counted once
    expect(manager.getStats()).toMatchObject({
      active: 1,
      waiting: 1,
      loading: 0,
    });

    querying.release();
    await turn;
    // the same turn
    await loading.takeTurn(undefined);
    await sleep(1);

    expect(manager.getStats()).toMatchObject({
      active: 1,
      waiting: 0,
      loading: 0,
    });

    loading.release();
    loading.release();
    await sleep(1);

    expect(manager.getStats()).toMatchObject({ active: 0, loading: 0 });
  });

  it("wait for each other above maxLoadingConnections", async ({
    createManager,
  }) => {
    const manager = createManager({ maxLoadingConnections: 1 });
    const first = await acquireLoading(manager);
    const second = acquireLoading(manager);
    await sleep(10);

    expect(manager.getStats()).toMatchObject({
      active: 0,
      waiting: 1,
      loading: 1,
    });

    // the first one goes on with its query
    await first.takeTurn(undefined);
    const { release } = await second;
    release();
    first.release();
  });

  it("take their turn by priority, with the other calls", async ({
    createManager,
  }) => {
    const manager = createManager({ maxConnections: 1 });
    const querying = await manager.acquire();
    const order: string[] = [];
    const load = async (priority: DuckdbPriority) => {
      const { takeTurn, release } = await acquireLoading(manager, priority);
      await takeTurn(undefined);
      order.push(`${priority} load`);
      release();
    };
    const query = async () => {
      const { release } = await manager.acquire();
      order.push("normal query");
      release();
    };
    const calls = [load("low"), query(), load("high")];
    await vi.waitFor(() => {
      expect(manager.getStats()).toMatchObject({ waiting: 3, loading: 0 });
    });
    querying.release();
    await Promise.all(calls);

    expect(order).toStrictEqual(["high load", "normal query", "low load"]);
  });

  it("only exist when asked", async ({ createManager }) => {
    const manager = createManager();
    const ds = new DuckdbDatasource({ connection: manager });
    const hasTurn = (held: DuckdbDatasource) =>
      getConnectionLifecycle(held.getConnection()).takeTurn !== undefined;

    await expect(
      ds.withConnection(async (held) => hasTurn(held))
    ).resolves.toBe(false);
    await expect(
      ds.withConnection(async (held) => hasTurn(held), { isLoading: true })
    ).resolves.toBe(true);
  });

  it("count in maxQueueSize, they need their turn later", async ({
    createManager,
  }) => {
    const manager = createManager({ maxConnections: 1, maxQueueSize: 1 });
    const first = await acquireLoading(manager);
    const second = await acquireLoading(manager);

    await expect(manager.acquire()).rejects.toThrow(DuckdbQueueFullError);

    // never refused themselves
    await first.takeTurn(undefined);
    const turn = second.takeTurn(undefined);

    await expect(manager.acquire({ isLoading: true })).rejects.toThrow(
      "(1 in use, 0 loading, 1 waiting)"
    );

    first.release();
    await turn;
    // only one is in use now
    const third = await acquireLoading(manager);
    third.release();
    second.release();
  });

  it.for([
    [0, 1],
    [1, 2],
  ] as const)(
    "are refused when they would wait for each other (maxQueueSize: %s)",
    async ([maxQueueSize, accepted], { createManager }) => {
      const manager = createManager({
        maxConnections: 4,
        maxLoadingConnections: 1,
        maxQueueSize,
      });
      const calls = Array.from({ length: accepted }, () =>
        acquireLoading(manager)
      );

      await expect(acquireLoading(manager)).rejects.toThrow(
        DuckdbQueueFullError
      );

      // there are connections for the queries
      const querying = await manager.acquire();
      querying.release();
      for (const call of calls) {
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        const { release } = await call;
        release();
      }
    }
  );

  it.for([
    ["signal", { message: "gone" }],
    ["aborted signal", { message: "gone" }],
    ["timeout", { name: "DuckdbAcquireTimeoutError" }],
  ] as const)(
    "stop waiting for their turn (%s)",
    async ([kind, expected], { createManager }) => {
      const manager = createManager({
        maxConnections: 1,
        acquireTimeoutMs: kind === "timeout" ? 200 : 5000,
      });
      const querying = await manager.acquire();
      const { connection, takeTurn, release } = await acquireLoading(manager);
      const controller = new AbortController();
      if (kind === "aborted signal") {
        controller.abort(new Error("gone"));
      }
      const turn = Promise.allSettled([takeTurn(controller.signal)]);
      await sleep(5);
      if (kind === "signal") {
        controller.abort(new Error("gone"));
      }

      await expect(turn).resolves.toMatchObject([{ reason: expected }]);

      // still there to clean up
      await connection.run("SELECT 1");
      release();
      querying.release();
      await sleep(1);

      expect(manager.getStats()).toMatchObject({
        active: 0,
        waiting: 0,
        loading: 0,
      });
    }
  );

  it("leave the queue when released meanwhile", async ({ createManager }) => {
    const manager = createManager({ maxConnections: 1 });
    const querying = await manager.acquire();
    const { takeTurn, release } = await acquireLoading(manager);
    const turn = Promise.allSettled([takeTurn(undefined)]);
    release();
    // right at once, never counted twice or less than zero
    for (let tick = 0; tick < 20; tick++) {
      expect(manager.getStats()).toMatchObject({ waiting: 0, loading: 0 });

      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await Promise.resolve();
    }

    // the connection in use isn't given back yet
    await expect(turn).resolves.toMatchObject([
      { reason: { message: "The connection was released" } },
    ]);
    expect(manager.getStats()).toMatchObject({
      active: 1,
      waiting: 0,
      loading: 0,
    });

    querying.release();
  });

  it("can't take their turn once released", async ({ createManager }) => {
    const manager = createManager({ maxConnections: 1, acquireTimeoutMs: 200 });
    const loading = await acquireLoading(manager);
    loading.release();

    await expect(loading.takeTurn(undefined)).rejects.toThrow(
      "The connection was released"
    );

    // the same for a work that its callback doesn't wait for
    const ds = new DuckdbDatasource({ connection: manager });
    const ended = Promise.withResolvers<undefined>();
    let late: Promise<void> | undefined;
    await ds.withConnection(
      async (held) => {
        const { takeTurn } = getConnectionLifecycle(held.getConnection());
        late = ended.promise.then(async () => await takeTurn?.(undefined));
        await Promise.resolve();
      },
      { isLoading: true }
    );
    ended.resolve(undefined);

    await expect(late).rejects.toThrow("The connection was released");

    // the only connection is available
    const next = await manager.acquire();

    expect(manager.getStats()).toMatchObject({ active: 1, loading: 0 });

    next.release();
  });

  it("give their turn back when released as they get it", async ({
    createManager,
  }) => {
    for (let ticks = 0; ticks < 20; ticks++) {
      const manager = createManager({ maxConnections: 1 });
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      const querying = await manager.acquire();
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      const { takeTurn, release } = await acquireLoading(manager);
      const turn = Promise.allSettled([takeTurn(undefined)]);
      querying.release();
      for (let tick = 0; tick < ticks; tick++) {
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await Promise.resolve();
      }
      release();
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await turn;
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await sleep(1);

      expect(manager.getStats()).toMatchObject({
        active: 0,
        waiting: 0,
        loading: 0,
      });
    }
  });

  it("aren't idle while they wait for their turn", async ({
    createManager,
  }) => {
    const manager = createManager({ maxConnections: 1, idleTimeoutMs: 200 });
    const ds = new DuckdbDatasource({ connection: manager });
    // running, not idle
    const querying = ds.query(sql`SELECT count(*) FROM range(3000000000)`, {
      timeout: 500,
    });
    await sleep(5);
    const loading = await acquireLoading(manager);
    await loading.takeTurn(undefined);

    expect(loading.signal?.aborted).toBe(false);

    loading.release();
    await querying;
  });

  it("take their turn while the manager closes", async ({ createManager }) => {
    const manager = createManager({ maxConnections: 1 });
    const querying = await manager.acquire();
    const loading = await acquireLoading(manager);
    let isClosed = false;
    const closing = (async () => {
      await manager.close({ gracePeriodMs: 5000 });
      isClosed = true;
    })();

    await expect(manager.acquire({ isLoading: true })).rejects.toThrow(
      DuckdbManagerClosedError
    );

    const turn = loading.takeTurn(undefined);
    querying.release();
    await turn;
    await sleep(10);

    expect(isClosed).toBe(false);
    expect(loading.signal?.aborted).toBe(false);

    loading.release();
    await closing;

    expect(isClosed).toBe(true);
  });

  it("are waited for by close(), before their turn", async ({
    createManager,
  }) => {
    const manager = createManager();
    const loading = await acquireLoading(manager);
    const closing = manager.close({ gracePeriodMs: 5000 });
    await sleep(20);

    expect(loading.signal?.aborted).toBe(false);

    await loading.takeTurn(undefined);
    loading.release();
    await closing;
  });

  it("give up once the grace period is over", async ({ createManager }) => {
    const manager = createManager({ maxConnections: 1 });
    await manager.acquire();
    const loading = await acquireLoading(manager);
    const turn = Promise.allSettled([loading.takeTurn(undefined)]);
    await manager.close({ gracePeriodMs: 10 });

    await expect(turn).resolves.toMatchObject([
      { reason: expect.any(DuckdbManagerClosedError) },
    ]);
    expect(manager.getStats()).toMatchObject({ active: 0, loading: 0 });
  });

  it.for([
    [{ maxConnections: 2 }, 16],
    [{ maxConnections: 50 }, 50],
    [{ maxConnections: 50, maxLoadingConnections: 4 }, 4],
  ] as const)(
    "are never fewer than maxConnections by default (%o)",
    async ([params, expected], { createManager }) => {
      expect(createManager(params).getStats().maxLoadingConnections).toBe(
        expected
      );
    }
  );

  it.for([0, -1, 1.5, Number.NaN])(
    "refuses maxLoadingConnections: %s",
    async (maxLoadingConnections, { createManager }) => {
      expect(() => createManager({ maxLoadingConnections })).toThrow(
        "maxLoadingConnections must be a positive integer"
      );
    }
  );
});

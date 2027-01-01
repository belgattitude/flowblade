import { AsyncLocalStorage } from "node:async_hooks";
import { stat } from "node:fs/promises";
import { setImmediate, setTimeout as sleep } from "node:timers/promises";

import { type DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { isTransientDbError } from "@flowblade/core";
import type { Logger } from "@logtape/logtape";
import { it as base, describe, expect, onTestFinished, vi } from "vitest";

import {
  DuckdbAcquireTimeoutError,
  DuckdbDatasource,
  type DuckdbDatasourceDefaultOptions,
  type DuckdbPriority,
  QErrors,
  sql,
} from "../index.ts";
import {
  DuckdbConnectionManager,
  type DuckdbConnectionManagerParams,
  DuckdbManagerClosedError,
  DuckdbQueueFullError,
  getConnectionLifecycle,
} from "./index.ts";

const it = base.extend<{
  instance: DuckDBInstance;
  createManager: (
    params?: Omit<DuckdbConnectionManagerParams, "instance">
  ) => DuckdbConnectionManager;
}>({
  // eslint-disable-next-line no-empty-pattern
  instance: async ({}, use) => {
    const instance = await DuckDBInstance.create();
    await use(instance);
    instance.closeSync();
  },
  createManager: async ({ instance }, use) => {
    const managers: DuckdbConnectionManager[] = [];
    await use((params) => {
      const manager = new DuckdbConnectionManager({ instance, ...params });
      managers.push(manager);
      return manager;
    });
    await Promise.all(
      managers.map((manager) => manager.close({ gracePeriodMs: 50 }))
    );
  },
});

const slowQuery = sql<{ n: string }>`
  SELECT count(*) AS n FROM range(100000000000) t(i) WHERE i % 7 = 3`;

const createGate = () => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  return { paused: promise, resume: () => resolve(true) };
};

const microtasks = async (count: number): Promise<void> => {
  for (let i = 0; i < count; i++) {
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    await Promise.resolve();
  }
};

// Captured at the top level: runs out of the transaction async context
const outside = AsyncLocalStorage.snapshot();

describe("DuckdbConnectionManager", () => {
  describe("scheduling", () => {
    const getOrder = async (
      manager: DuckdbConnectionManager,
      priorities: (DuckdbPriority | undefined)[]
    ) => {
      const first = await manager.acquire();
      const order: number[] = [];
      const calls = priorities.map(async (priority, index) => {
        const lease = await manager.acquire({ priority });
        order.push(index);
        lease.release();
      });
      first.release();
      await Promise.all(calls);
      return order;
    };

    it("serves the highest priority first, then the first to ask", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 1 });

      await expect(
        getOrder(manager, ["low", undefined, "high", "normal", "high", "low"])
      ).resolves.toStrictEqual([2, 4, 1, 3, 0, 5]);
    });

    it("ignores the priorities with fifo", async ({ createManager }) => {
      const manager = createManager({ maxConnections: 1, scheduling: "fifo" });

      await expect(
        getOrder(manager, ["low", "high", "normal"])
      ).resolves.toStrictEqual([0, 1, 2]);
    });

    it("never uses more than maxConnections", async ({ createManager }) => {
      const manager = createManager({ maxConnections: 2 });
      const ds = new DuckdbDatasource({ connection: manager });
      let maxActive = 0;

      await Promise.all(
        Array.from({ length: 20 }, () =>
          ds.withConnection(async () => {
            maxActive = Math.max(maxActive, manager.getStats().active);
            await sleep(1);
          })
        )
      );

      expect(maxActive).toBe(2);

      await vi.waitFor(() => {
        expect(manager.getStats()).toStrictEqual({
          active: 0,
          waiting: 0,
          maxConnections: 2,
          loading: 0,
          maxLoadingConnections: 16,
        });
      });
    });

    it("uses the priority of the call, then of the datasource", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 1 });
      const normal = new DuckdbDatasource({ connection: manager });
      const high = new DuckdbDatasource({
        connection: manager,
        priority: "high",
      });
      const lease = await manager.acquire();
      const order: string[] = [];
      const query = sql`SELECT 1`;
      const run = async (name: string, call: Promise<unknown>) => {
        await call;
        order.push(name);
      };

      const calls = [
        run("low query", high.query(query, { priority: "low" })),
        run("normal", normal.query(query)),
        run("high", high.query(query)),
        run("high query", normal.query(query, { priority: "high" })),
        run(
          "high stream",
          Array.fromAsync(normal.stream(query, { priority: "high" }))
        ),
        run(
          "high tx",
          normal.transaction((tx) => tx.query(query), { priority: "high" })
        ),
      ];
      lease.release();
      await Promise.all(calls);

      expect(order).toStrictEqual([
        "high",
        "high query",
        "high stream",
        "high tx",
        "normal",
        "low query",
      ]);
    });
  });

  describe("waiting for a connection", () => {
    it("fails after acquireTimeoutMs", async ({ createManager }) => {
      const manager = createManager({
        maxConnections: 1,
        acquireTimeoutMs: 20,
      });
      const ds = new DuckdbDatasource({ connection: manager });
      const lease = await manager.acquire();

      const { error } = await ds.query(sql`SELECT 1`);

      expect(error).toMatchObject({
        code: "QUERY_FAILED",
        cause: expect.any(DuckdbAcquireTimeoutError),
      });
      expect(manager.getStats()).toMatchObject({ active: 1, waiting: 0 });

      lease.release();

      await expect(ds.query(sql`SELECT 1`)).resolves.toMatchObject({
        error: undefined,
      });
    });

    it("stops waiting when the signal or the timeout aborts", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 1 });
      const ds = new DuckdbDatasource({ connection: manager });
      await manager.acquire();
      const reason = new Error("left");
      const controller = new AbortController();

      const bySignal = ds.query(sql`SELECT 1`, { signal: controller.signal });
      const byTimeout = ds.query(sql`SELECT 1`, { timeout: 10 });
      controller.abort(reason);
      const [first, second] = await Promise.all([bySignal, byTimeout]);

      expect(first.error).toMatchObject({ code: "ABORTED", cause: reason });
      expect(second.error).toMatchObject({
        code: "ABORTED",
        cause: expect.objectContaining({ name: "TimeoutError" }),
      });
      expect(manager.getStats().waiting).toBe(0);
    });

    it("keeps the slot of a connection in use when its signal aborts", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 1 });
      const controller = new AbortController();
      const lease = await manager.acquire({ signal: controller.signal });

      controller.abort();
      await sleep(5);

      expect(manager.getStats().active).toBe(1);

      lease.release();
      lease.release();
      const next = await manager.acquire();
      await sleep(5);

      expect(manager.getStats().active).toBe(1);

      next.release();
    });

    it("gives the connection back when onConnect fails", async ({
      createManager,
    }) => {
      const onConnect = vi
        .fn<() => Promise<void>>()
        .mockRejectedValueOnce(new Error("no schema"));
      const manager = createManager({ maxConnections: 1, onConnect });
      const ds = new DuckdbDatasource({ connection: manager });

      const failed = await ds.query(sql`SELECT 1`);
      const next = await ds.query(sql`SELECT 1`);

      expect(failed.error?.message).toContain("no schema");
      expect(next.error).toBeUndefined();
    });

    it("gives up when onConnect never ends", async ({ createManager }) => {
      const never = Promise.withResolvers<undefined>();
      const onConnect = vi
        .fn<() => Promise<undefined>>()
        .mockReturnValueOnce(never.promise)
        .mockReturnValueOnce(never.promise)
        .mockResolvedValue(undefined);
      const manager = createManager({
        maxConnections: 1,
        acquireTimeoutMs: 1000,
        onConnect,
      });
      const ds = new DuckdbDatasource({ connection: manager });

      const byTimeout = await ds.query(sql`SELECT 1`, { timeout: 20 });
      const byAcquire = await ds.query(sql`SELECT 1`);
      const next = await ds.query(sql`SELECT 1`);

      expect(byTimeout.error?.code).toBe("ABORTED");
      expect(byAcquire.error?.cause).toBeInstanceOf(DuckdbAcquireTimeoutError);
      expect(next.error).toBeUndefined();
      await expect.poll(() => manager.getStats().active).toBe(0);
    });

    it("gives up connecting when aborted, closes the late connection", async ({
      instance,
      createManager,
    }) => {
      const gate = createGate();
      const connect = instance.connect.bind(instance);
      const late = Promise.withResolvers<DuckDBConnection>();
      const spy = vi
        .spyOn(instance, "connect")
        .mockImplementationOnce(async () => {
          await gate.paused;
          const connection = await connect();
          late.resolve(connection);
          return connection;
        });
      const onConnect = vi.fn<() => Promise<void>>().mockResolvedValue();
      const manager = createManager({ maxConnections: 1, onConnect });
      const controller = new AbortController();
      const reason = new Error("client left");

      const aborted = Promise.allSettled([
        manager.acquire({ signal: controller.signal }),
      ]);
      await vi.waitFor(() => {
        expect(spy).toHaveBeenCalledOnce();
      });
      controller.abort(reason);

      // while it's still connecting: its slot is in use
      await expect(aborted).resolves.toStrictEqual([
        { status: "rejected", reason },
      ]);
      expect(manager.getStats().active).toBe(1);

      gate.resume();
      const connection = await late.promise;

      await expect.poll(() => manager.getStats().active).toBe(0);
      await expect(connection.run("SELECT 1")).rejects.toThrow(
        /closed|disconnected/iu
      );
      expect(onConnect).not.toHaveBeenCalled();

      // the slot can be used again
      const lease = await manager.acquire();
      lease.release();
      spy.mockRestore();
    });

    it("gives up whenever it aborts between connect and onConnect", async ({
      instance,
      createManager,
    }) => {
      const connect = instance.connect.bind(instance);
      const never = Promise.withResolvers<undefined>();
      const manager = createManager({
        maxConnections: 1,
        acquireTimeoutMs: Infinity,
        onConnect: () => never.promise,
      });
      // one more microtask each time
      const acquireAndAbort = async (ticks: number) => {
        const controller = new AbortController();
        const abortLater = async () => {
          await microtasks(ticks);
          controller.abort(new Error("client left"));
        };
        const spy = vi
          .spyOn(instance, "connect")
          .mockImplementationOnce(async () => {
            const connection = await connect();
            void abortLater();
            return connection;
          });
        try {
          await manager.acquire({ signal: controller.signal });
          return "acquired";
        } catch (error) {
          return (error as Error).message;
        } finally {
          spy.mockRestore();
        }
      };
      for (let ticks = 0; ticks < 12; ticks++) {
        // oxlint-disable-next-line no-await-in-loop -- one connection
        const outcome = await Promise.race([
          acquireAndAbort(ticks),
          sleep(3000, "waiting"),
        ]);

        expect({ ticks, outcome }).toStrictEqual({
          ticks,
          outcome: "client left",
        });
      }

      await expect.poll(() => manager.getStats().active).toBe(0);
    });

    it("doesn't run onConnect when aborted as the connection opens", async ({
      instance,
      createManager,
    }) => {
      const controller = new AbortController();
      const connect = instance.connect.bind(instance);
      const spy = vi
        .spyOn(instance, "connect")
        .mockImplementationOnce(async () => {
          const connection = await connect();
          controller.abort(new Error("client left"));
          return connection;
        });
      const onConnect = vi.fn<() => Promise<void>>().mockResolvedValue();
      const manager = createManager({ maxConnections: 1, onConnect });

      await expect(
        manager.acquire({ signal: controller.signal })
      ).rejects.toThrow("client left");
      expect(onConnect).not.toHaveBeenCalled();
      await expect.poll(() => manager.getStats().active).toBe(0);

      spy.mockRestore();
    });

    it("fails with the error of the instance when it can't connect", async ({
      instance,
      createManager,
    }) => {
      const spy = vi
        .spyOn(instance, "connect")
        .mockRejectedValueOnce(new Error("no connection"));
      const manager = createManager({ maxConnections: 1 });

      await expect(manager.acquire()).rejects.toThrow("no connection");
      await expect.poll(() => manager.getStats().active).toBe(0);

      spy.mockRestore();
    });

    it("leaves threads to the process with the default maxConnections", async ({
      createManager,
    }) => {
      const manager = createManager();
      const ds = new DuckdbDatasource({ connection: manager });
      const controller = new AbortController();
      const { signal } = controller;
      const { maxConnections } = manager.getStats();
      const queries = Array.from({ length: maxConnections }, () =>
        ds.query(slowQuery, { signal })
      );
      await sleep(50);

      await expect(
        Promise.race([
          stat(import.meta.filename).then(() => "read"),
          sleep(3000, "blocked"),
        ])
      ).resolves.toBe("read");

      controller.abort();
      const results = await Promise.all(queries);

      expect(results.map(({ error }) => error?.code)).toStrictEqual(
        results.map(() => "ABORTED")
      );
    });

    it("waits for a query between two retries after withConnection()", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 2 });
      const ds = new DuckdbDatasource({ connection: manager });
      await ds.queryOrThrow(sql`CREATE TABLE t AS SELECT 0 AS n`);
      const update = sql`UPDATE t SET n = n + 1`;
      const waiting = createGate();
      const queries: ReturnType<typeof ds.query>[] = [];
      const ended: Promise<void>[] = [];

      await ds.transactionOrThrow(async (tx) => {
        await tx.queryOrThrow(update);
        const holding = outside(() =>
          ds.withConnection(async (conn) => {
            queries.push(
              conn.query(update, {
                retry: {
                  maxAttempts: 50,
                  baseDelayMs: 30,
                  maxDelayMs: 30,
                  shouldRetry: (failure) => {
                    waiting.resume();
                    return isTransientDbError(failure);
                  },
                },
              })
            );
            await waiting.paused;
          })
        );
        ended.push(holding);
        await waiting.paused;
      });
      await Promise.all(ended);
      const [query] = await Promise.all(queries);

      expect(query?.error).toBeUndefined();
      await expect(
        ds.queryOneOrThrow(sql`SELECT n FROM t`)
      ).resolves.toMatchObject({ data: { n: 2 } });
    });

    it("waits for a transaction not awaited in withConnection()", async ({
      createManager,
    }) => {
      const ds = new DuckdbDatasource({
        connection: createManager({ maxConnections: 1 }),
      });
      const pending: ReturnType<typeof ds.transaction>[] = [];

      await ds.withConnection(async (conn) => {
        await conn.queryOrThrow(sql`CREATE TABLE t (n INTEGER)`);
        pending.push(
          conn.transaction(async (tx) => {
            await tx.queryOrThrow(sql`INSERT INTO t VALUES (1)`);
            await sleep(30);
            await tx.queryOrThrow(sql`INSERT INTO t VALUES (2)`);
          })
        );
      });
      const [result] = await Promise.all(pending);

      expect(result?.error).toBeUndefined();
      await expect(
        ds.queryOneOrThrow(sql`SELECT count(*)::INTEGER AS n FROM t`)
      ).resolves.toMatchObject({ data: { n: 2 } });
    });

    it("doesn't start withConnection() with an aborted signal", async ({
      createManager,
      instance,
    }) => {
      const manager = createManager();
      const connection = await instance.connect();
      const signal = AbortSignal.abort(new Error("client left"));
      const fn = vi.fn<() => Promise<void>>().mockResolvedValue();

      for (const ds of [
        new DuckdbDatasource({ connection: manager }),
        new DuckdbDatasource({ connection }),
      ]) {
        // oxlint-disable-next-line no-await-in-loop -- one at a time
        await expect(ds.withConnection(fn, { signal })).rejects.toThrow(
          "client left"
        );
      }

      // the connection is already held
      await new DuckdbDatasource({ connection: manager }).withConnection(
        async (conn) => {
          await expect(conn.withConnection(fn, { signal })).rejects.toThrow(
            "client left"
          );
        }
      );

      expect(fn).not.toHaveBeenCalled();

      connection.closeSync();
    });

    it("doesn't start withConnection() when aborted as the connection is given", async ({
      instance,
    }) => {
      const connection = await instance.connect();
      const controller = new AbortController();
      const release = vi.fn<() => void>();
      const fn = vi.fn<() => Promise<void>>().mockResolvedValue();
      const ds = new DuckdbDatasource({
        connection: {
          acquire: async () => {
            queueMicrotask(() => {
              controller.abort(new Error("client left"));
            });
            return { connection, release };
          },
        },
      });

      await expect(
        ds.withConnection(fn, { signal: controller.signal })
      ).rejects.toThrow("client left");
      expect(fn).not.toHaveBeenCalled();
      expect(release).toHaveBeenCalledOnce();

      connection.closeSync();
    });

    it("waits for the queries still running after withConnection()", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 1 });
      const ds = new DuckdbDatasource({ connection: manager });
      const queries: ReturnType<typeof ds.query>[] = [];
      const start = Date.now();

      const failing = ds.withConnection(async (conn) => {
        queries.push(conn.query(slowQuery, { timeout: 200 }));
        await sleep(20);
        throw new Error("early");
      });
      const settled = Promise.allSettled([failing]);
      await sleep(80);

      // the slot isn't given to another query meanwhile
      expect(manager.getStats().active).toBe(1);

      const [{ status }] = await settled;
      const [query] = await Promise.all(queries);

      expect(status).toBe("rejected");
      // the timeout still applies
      expect(query?.error?.code).toBe("ABORTED");
      expect(Date.now() - start).toBeLessThan(1500);
      await expect.poll(() => manager.getStats().active).toBe(0);
    });

    it("closes the streams left open by withConnection()", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 1 });
      const ds = new DuckdbDatasource({ connection: manager });

      const stream = await ds.withConnection(async (conn) => {
        const opened = conn.stream(sql`SELECT * FROM range(100000)`);
        await opened.next();
        return opened;
      });

      await expect.poll(() => manager.getStats().active).toBe(0);
      await expect(stream.next()).rejects.toBeInstanceOf(QErrors.Aborted);
    });

    it("gives the connection of an aborted stream back, even when not read", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 2 });
      const ds = new DuckdbDatasource({ connection: manager });
      const controller = new AbortController();
      const query = sql`SELECT * FROM range(100000)`;
      const streams = [
        ds.stream(query, { signal: controller.signal }),
        ds.stream(query, { timeout: 50 }),
      ];
      await Promise.all(streams.map(async (stream) => await stream.next()));

      expect(manager.getStats().active).toBe(2);

      controller.abort();

      await expect.poll(() => manager.getStats().active).toBe(0);

      for (const stream of streams) {
        // oxlint-disable-next-line no-await-in-loop -- one at a time
        await expect(stream.next()).rejects.toBeInstanceOf(QErrors.Aborted);
      }
    });

    it("stops watching an aborted stream, even when not read", async ({
      createManager,
    }) => {
      const setTimer = vi.spyOn(globalThis, "setInterval");
      const clearTimer = vi.spyOn(globalThis, "clearInterval");
      const controller = new AbortController();
      const stream = new DuckdbDatasource({
        connection: createManager(),
      }).stream(sql`FROM range(100000)`, { signal: controller.signal });
      await stream.next();
      const timer = setTimer.mock.results.at(-1)?.value as NodeJS.Timeout;
      controller.abort(new Error("client left"));
      const cleared = clearTimer.mock.calls.map(([t]) => t);
      setTimer.mockRestore();
      clearTimer.mockRestore();

      expect(timer).toBeDefined();
      expect(cleared).toContain(timer);
      await expect(stream.next()).rejects.toMatchObject({ code: "ABORTED" });
    });

    it("refuses invalid params", async ({ instance, createManager }) => {
      for (const maxConnections of [0, 1.5, Number.NaN, Infinity]) {
        expect(
          () => new DuckdbConnectionManager({ instance, maxConnections })
        ).toThrow(RangeError);
      }

      for (const maxQueueSize of [-1, 1.5, Number.NaN, -Infinity]) {
        expect(() => createManager({ maxQueueSize })).toThrow(
          "maxQueueSize must be a non-negative integer or Infinity"
        );
      }

      expect(() => createManager({ acquireTimeoutMs: 0 })).toThrow(RangeError);
      await expect(
        // @ts-expect-error unknown level, ie: from a JS caller
        createManager().acquire({ priority: "urgent" })
      ).rejects.toThrow('priority must be "low", "normal" or "high"');
    });
  });

  describe("maxQueueSize", () => {
    const update = sql`UPDATE t SET n = n + 1`;
    const full = expect.objectContaining({ name: "DuckdbQueueFullError" });

    it("refuses the next calls right away, they never run", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 1, maxQueueSize: 1 });
      const ds = new DuckdbDatasource({ connection: manager });
      await ds.queryOrThrow(sql`CREATE TABLE t AS SELECT 0 AS n`);
      const lease = await manager.acquire();
      const accepted = ds.query(sql`SELECT 1`);
      const callback = vi.fn<() => Promise<void>>(async () => undefined);

      const query = await ds.query(update);
      const transaction = await ds.transaction(callback);

      expect(query.error).toMatchObject({
        code: "QUERY_FAILED",
        message:
          "The queue of the DuckdbConnectionManager is full (1 in use, 0 loading, 1 waiting)",
        cause: expect.any(DuckdbQueueFullError),
      });
      // it didn't wait, nor run
      expect(query.meta.getLatestSpan()?.timeMs).toBe(0);
      expect(query.meta.getSpansByType("sql")[0]?.acquireTimeMs).toBeLessThan(
        500
      );
      expect(transaction.error).toMatchObject({
        code: "TRANSACTION_FAILED",
        cause: full,
      });
      await expect(ds.stream(update).next()).rejects.toMatchObject({
        code: "QUERY_FAILED",
        cause: full,
      });
      await expect(ds.withConnection(callback)).rejects.toBeInstanceOf(
        DuckdbQueueFullError
      );
      expect(manager.getStats()).toMatchObject({ active: 1, waiting: 1 });

      lease.release();

      await expect(accepted).resolves.toMatchObject({ error: undefined });
      await expect(ds.queryOrThrow(sql`FROM t`)).resolves.toMatchObject({
        data: [{ n: 0 }],
      });
      expect(callback).not.toHaveBeenCalled();
    });

    it.for(["priority", "fifo"] as const)(
      "is exact for the calls of a same tick, whatever their priority (%s)",
      async (scheduling, { createManager }) => {
        const manager = createManager({
          maxConnections: 2,
          maxQueueSize: 3,
          scheduling,
        });
        const priorities = [
          ...Array.from({ length: 6 }, () => "low" as const),
          "high" as const,
        ];

        const results = await Promise.allSettled(
          priorities.map(async (priority) => {
            const lease = await manager.acquire({ priority });
            await sleep(1);
            lease.release();
          })
        );

        expect(results.map(({ status }) => status)).toStrictEqual([
          ...Array.from({ length: 5 }, () => "fulfilled"),
          "rejected",
          "rejected",
        ]);
        expect(results.at(-1)).toMatchObject({ reason: full });
      }
    );

    it("only refuses without a free connection with 0", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 2, maxQueueSize: 0 });
      const [first, second] = await Promise.all([
        manager.acquire(),
        manager.acquire(),
      ]);

      await expect(manager.acquire()).rejects.toThrow(
        "is full (2 in use, 0 loading, 0 waiting)"
      );

      // free at once, even if the queue doesn't know it yet
      first.release();
      const [third, refused] = await Promise.allSettled([
        manager.acquire(),
        manager.acquire(),
      ]);

      expect(third.status).toBe("fulfilled");
      expect(refused).toMatchObject({ status: "rejected", reason: full });

      second.release();
    });

    it("gives the place of a call that gave up back", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 1, maxQueueSize: 1 });
      const lease = await manager.acquire();
      const reason = new Error("left");
      const controller = new AbortController();

      const aborted = manager.acquire({ signal: controller.signal });
      controller.abort(reason);
      const next = manager.acquire({ signal: AbortSignal.timeout(10) });

      await expect(Promise.allSettled([aborted, next])).resolves.toMatchObject([
        { status: "rejected", reason },
        { status: "rejected", reason: { name: "TimeoutError" } },
      ]);

      const last = manager.acquire();
      lease.release();
      const { release } = await last;
      release();
    });

    it("gives the place back after acquireTimeoutMs", async ({
      createManager,
    }) => {
      const manager = createManager({
        maxConnections: 1,
        maxQueueSize: 1,
        acquireTimeoutMs: 10,
      });
      await manager.acquire();

      for (let i = 0; i < 2; i++) {
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await expect(manager.acquire()).rejects.toBeInstanceOf(
          DuckdbAcquireTimeoutError
        );
      }
    });

    it("gives the connection back when it can't be opened", async ({
      createManager,
    }) => {
      const onConnect = vi.fn<() => void>().mockImplementationOnce(() => {
        throw new Error("no schema");
      });
      const manager = createManager({
        maxConnections: 1,
        maxQueueSize: 0,
        onConnect,
      });

      await expect(manager.acquire()).rejects.toThrow("no schema");
      await expect(manager.acquire()).resolves.toBeDefined();
      await expect(manager.acquire()).rejects.toBeInstanceOf(
        DuckdbQueueFullError
      );
    });

    it("reports a closed manager rather than a full queue", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 1, maxQueueSize: 1 });
      await manager.acquire();
      const waiting = manager.acquire();
      const closing = manager.close({ gracePeriodMs: 0 });
      const results = await Promise.allSettled([waiting, manager.acquire()]);
      await closing;

      expect(results).toMatchObject([
        { reason: expect.any(DuckdbManagerClosedError) },
        { reason: expect.any(DuckdbManagerClosedError) },
      ]);
    });

    it("still tells about the conflict when a retry is refused", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 2, maxQueueSize: 0 });
      const ds = new DuckdbDatasource({ connection: manager });
      await ds.queryOrThrow(sql`CREATE TABLE t AS SELECT 0 AS n`);
      const gate = createGate();
      const updated = createGate();
      const locking = ds.transactionOrThrow(async (tx) => {
        await tx.queryOrThrow(update);
        updated.resume();
        await gate.paused;
      });
      await updated.paused;
      const leases: Promise<{ release: () => void }>[] = [];
      const retry = {
        baseDelayMs: 0,
        // another call takes the connection before the retry
        shouldRetry: (failure: unknown) => {
          const isConflict =
            failure instanceof QErrors.QueryConflict ||
            failure instanceof QErrors.TransactionConflict;
          if (isConflict) {
            leases.push(manager.acquire());
          }
          return isConflict;
        },
      };
      const releaseLeases = async () => {
        for (const { release } of await Promise.all(leases.splice(0))) {
          release();
        }
      };

      const query = await ds.query(update, { retry });
      await releaseLeases();
      const transaction = await ds.transaction(
        async (tx) => await tx.queryOrThrow(update),
        { retry }
      );
      await releaseLeases();

      expect(query.error).toMatchObject({
        code: "QUERY_FAILED",
        cause: {
          name: "DuckdbQueueFullError",
          cause: { code: "QUERY_CONFLICT" },
        },
      });
      expect(transaction.error).toMatchObject({
        code: "TRANSACTION_FAILED",
        cause: {
          name: "DuckdbQueueFullError",
          cause: { code: "TRANSACTION_CONFLICT" },
        },
      });

      gate.resume();
      await locking;
    });
  });

  describe("datasource", () => {
    it("runs queries while a stream and a transaction are open", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 3 });
      const ds = new DuckdbDatasource({ connection: manager });
      await ds.queryOrThrow(sql`CREATE TABLE product (id INTEGER)`);
      const count = sql<{ n: number }>`SELECT count(*)::INT AS n FROM product`;
      const gate = createGate();
      const inserted = createGate();
      const stream = ds.stream(sql`SELECT * FROM range(100000)`);
      await stream.next();

      const transaction = ds.transactionOrThrow(async (tx) => {
        await tx.queryOrThrow(sql`INSERT INTO product VALUES (1)`);
        // the datasource of the manager runs in the transaction as well
        const { data } = await ds.queryOneOrThrow(count);
        inserted.resume();
        await gate.paused;
        return data.n;
      });
      await inserted.paused;
      const outside = await ds.queryOneOrThrow(count);
      gate.resume();

      expect(outside.data.n).toBe(0);
      await expect(transaction).resolves.toMatchObject({ data: 1 });
      await expect(ds.queryOneOrThrow(count)).resolves.toMatchObject({
        data: { n: 1 },
      });

      await stream.return?.(undefined);
      await vi.waitFor(() => {
        expect(manager.getStats().active).toBe(0);
      });
    });

    it.for(["commit", "rollback"] as const)(
      "ends the scope of the connection after the %s of a transaction",
      async (end, { createManager }) => {
        const manager = createManager();
        const ds = new DuckdbDatasource({ connection: manager });
        const steps: string[] = [];
        let connection: DuckDBConnection | undefined;
        await ds.transaction(async (tx) => {
          connection = tx.getConnection();
          const { endSignal, track } = getConnectionLifecycle(connection);
          endSignal?.addEventListener("abort", () => {
            const cleanup = async () => {
              await sleep(20);
              // still open, and out of the transaction
              await tx.getConnection().run("CHECKPOINT");
              steps.push("cleaned up");
            };
            void track(cleanup());
          });
          if (end === "rollback") {
            tx.rollback();
          }
        });
        steps.push("ended");

        expect(steps).toStrictEqual(["cleaned up", "ended"]);
        await expect(connection?.run("SELECT 1")).rejects.toThrow(
          /disconnected/
        );
      }
    );

    it("reports the end of a connection already given back", async ({
      createManager,
    }) => {
      const ds = new DuckdbDatasource({ connection: createManager() });
      const connection = await ds.withConnection(async (held) =>
        held.getConnection()
      );

      expect(getConnectionLifecycle(connection).endSignal?.aborted).toBe(true);
    });

    it("forgets the ended callbacks when each one starts the next", async ({
      createManager,
    }) => {
      const ds = new DuckdbDatasource({ connection: createManager() });
      const run = vi.spyOn(AsyncLocalStorage.prototype, "run");
      const done = Promise.withResolvers<undefined>();
      const poll = async (remaining: number): Promise<void> => {
        const next = Promise.withResolvers<undefined>();
        const callback = async () => {
          // in the async context of the callback, once it has ended
          void (async () => {
            await next.promise;
            if (remaining === 0) {
              done.resolve(undefined);
            } else {
              await poll(remaining - 1);
            }
          })();
        };
        await (remaining % 2 === 0
          ? ds.withConnection(callback)
          : ds.transactionOrThrow(callback));
        next.resolve(undefined);
      };
      await poll(20);
      await done.promise;
      const holds = run.mock.calls.map(([store]) =>
        Array.isArray(store) ? store.length : 0
      );
      run.mockRestore();

      expect(Math.max(...holds)).toBe(1);
    });

    it("only interrupts the aborted query", async ({ createManager }) => {
      const ds = new DuckdbDatasource({
        connection: createManager({ maxConnections: 2 }),
      });

      const [aborted, other] = await Promise.all([
        ds.query(slowQuery, { timeout: 50 }),
        ds.query(
          sql`SELECT count(*) AS n FROM range(300000000) t(i) WHERE i % 7 = 3`
        ),
      ]);

      expect(aborted.error?.code).toBe("ABORTED");
      expect(other.error).toBeUndefined();
    });

    it("rolls back, reports the conflicts and gives the connection back", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 2 });
      const ds = new DuckdbDatasource({ connection: manager });
      await ds.queryOrThrow(sql`CREATE TABLE t AS SELECT 1 AS id, 0 AS n`);
      const update = sql`UPDATE t SET n = n + 1`;

      const outer = await ds.transaction(async (tx) => {
        await tx.queryOrThrow(update);
        tx.rollback("no");
      });
      const nested = await ds.transaction(() =>
        ds.transactionOrThrow(async () => 1)
      );
      const gate = createGate();
      const updated = createGate();
      const first = ds.transaction(async (tx) => {
        await tx.queryOrThrow(update);
        updated.resume();
        await gate.paused;
      });
      await updated.paused;
      const second = await ds.transaction((tx) => tx.queryOrThrow(update));
      gate.resume();

      expect(outer.error?.code).toBe("ROLLED_BACK");
      expect(nested.error?.message).toContain("Nested transactions");
      expect(second.error?.code).toBe("TRANSACTION_CONFLICT");
      await expect(first).resolves.toMatchObject({ error: undefined });
      await expect(
        ds.queryOneOrThrow(sql`SELECT n FROM t`)
      ).resolves.toMatchObject({ data: { n: 1 } });

      await vi.waitFor(() => {
        expect(manager.getStats().active).toBe(0);
      });
    });

    it("reports a conflict outside of a transaction as QUERY_CONFLICT", async ({
      createManager,
    }) => {
      const ds = new DuckdbDatasource({
        connection: createManager({ maxConnections: 2 }),
      });
      await ds.queryOrThrow(sql`CREATE TABLE t AS SELECT 1 AS id, 0 AS n`);
      const update = sql`UPDATE t SET n = n + 1 RETURNING n`;

      const [query, thrown, streamed, inOtherTx] = await ds
        .transactionOrThrow(async (tx) => {
          await tx.queryOrThrow(update);
          // another async context: these run outside of the transaction
          return await outside(async () => {
            const catchError = async (fn: () => Promise<unknown>) => {
              try {
                return await fn();
              } catch (error) {
                return error;
              }
            };
            return [
              await ds.query(update),
              await catchError(async () => await ds.queryOrThrow(update)),
              await catchError(
                async () => await Array.fromAsync(ds.stream(update))
              ),
              await ds.transaction(async (other) => {
                const { error } = await other.query(update);

                expect(error?.code).toBe("QUERY_FAILED");
              }),
            ] as const;
          });
        })
        .then(({ data }) => data);

      expect(query.error).toMatchObject({
        code: "QUERY_CONFLICT",
        cause: expect.objectContaining({
          message: expect.stringContaining("Conflict on update"),
        }),
      });
      expect(thrown).toBeInstanceOf(QErrors.QueryConflict);
      expect(streamed).toBeInstanceOf(QErrors.QueryConflict);
      expect(inOtherTx.error?.code).toBe("TRANSACTION_CONFLICT");
      // once the transaction is committed
      await expect(ds.query(update)).resolves.toMatchObject({
        error: undefined,
        data: [{ n: 2 }],
      });
    });

    it("retries a transaction whose table is altered meanwhile", async ({
      createManager,
    }) => {
      const ds = new DuckdbDatasource({ connection: createManager() });
      await ds.queryOrThrow(sql`CREATE TABLE t AS SELECT 0 AS n`);
      let attempts = 0;
      const { error } = await ds.transaction(
        async (tx) => {
          attempts++;
          await tx.queryOrThrow(sql`UPDATE t SET n = n + 1`);
          if (attempts === 1) {
            await outside(
              async () =>
                await ds.queryOrThrow(sql`ALTER TABLE t ADD COLUMN z INTEGER`)
            );
          }
        },
        { retry: { maxAttempts: 3 } }
      );

      expect(error).toBeUndefined();
      expect(attempts).toBe(2);
    });

    it("doesn't report a failed commit as QUERY_CONFLICT", async ({
      instance,
      createManager,
    }) => {
      const ds = new DuckdbDatasource({ connection: createManager() });
      await ds.queryOrThrow(sql`CREATE TABLE t (id INTEGER PRIMARY KEY)`);
      const connection = await instance.connect();
      const shared = new DuckdbDatasource({ connection });
      const commit = async (text: string) => {
        await connection.run("BEGIN");
        await connection.run("INSERT INTO t VALUES (1)");
        await ds.queryOrThrow(sql`INSERT INTO t VALUES (1)`);
        const { error } = await shared.query({ text, values: [] });
        await ds.queryOrThrow(sql`DELETE FROM t`);
        return error?.code;
      };

      // the insert is rolled back: running the commit again isn't enough
      await expect(commit("COMMIT")).resolves.toBe("QUERY_FAILED");
      await expect(commit("/* save */ commit")).resolves.toBe("QUERY_FAILED");
      await expect(commit("-- save\nEND")).resolves.toBe("QUERY_FAILED");

      connection.closeSync();
    });

    it("streams on a connection given again by a custom provider", async ({
      instance,
    }) => {
      const connection = await instance.connect();
      const ds = new DuckdbDatasource({
        connection: {
          acquire: async () => {
            return { connection, release: () => undefined };
          },
        },
      });
      const query = sql`SELECT 1 AS one`;
      await ds.withConnection(async (held) => await held.queryOrThrow(query));

      await expect(Array.fromAsync(ds.stream(query))).resolves.toStrictEqual([
        { one: 1 },
      ]);

      connection.closeSync();
    });

    it("rolls back a transaction whose lease aborts as soon as it's given", async ({
      instance,
    }) => {
      const outcomes: unknown[] = [];
      for (let ticks = 0; ticks < 12; ticks++) {
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        const connection = await instance.connect();
        const closing = new AbortController();
        const abortLater = async () => {
          await microtasks(ticks);
          closing.abort(new DuckdbManagerClosedError());
        };
        const ds = new DuckdbDatasource({
          connection: {
            acquire: async () => {
              void abortLater();
              return {
                connection,
                signal: closing.signal,
                release: () => {
                  connection.closeSync();
                },
              };
            },
          },
        });
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        const { error } = await ds.transaction(async () => {
          await sleep(1);
        });
        outcomes.push(error?.code);
      }

      expect(new Set(outcomes)).toStrictEqual(new Set(["ABORTED"]));
    });

    it("reports a conflict without waiting for the next queries of the connection", async ({
      instance,
      createManager,
    }) => {
      const ds = new DuckdbDatasource({ connection: createManager() });
      await ds.queryOrThrow(sql`CREATE TABLE t AS SELECT 0 AS n`);
      const connection = await instance.connect();
      const shared = new DuckdbDatasource({ connection });
      const controller = new AbortController();
      const { signal } = controller;

      await ds.transactionOrThrow(async (tx) => {
        await tx.queryOrThrow(sql`UPDATE t SET n = 1`);
        const update = sql`UPDATE t SET n = 2`;
        const readStream = async () => {
          try {
            await Array.fromAsync(shared.stream(update));
            return { error: undefined };
          } catch (error) {
            return { error };
          }
        };
        const conflicts = [shared.query(update), readStream()];
        // behind them on the same connection
        const slow = shared.query(slowQuery, { signal });

        await expect(
          Promise.race([Promise.all(conflicts), sleep(2000, "waiting")])
        ).resolves.toMatchObject([
          { error: { code: "QUERY_CONFLICT" } },
          { error: { code: "QUERY_CONFLICT" } },
        ]);

        controller.abort();
        await slow;
      });

      connection.closeSync();
    });

    describe("retry", () => {
      const update = sql`UPDATE t SET n = n + 1`;
      const createTable = async (
        manager: DuckdbConnectionManager,
        defaultOptions?: DuckdbDatasourceDefaultOptions
      ) => {
        const ds = new DuckdbDatasource({
          connection: manager,
          ...(defaultOptions === undefined ? {} : { defaultOptions }),
        });
        await ds.queryOrThrow(sql`CREATE TABLE t AS SELECT 1 AS id, 0 AS n`);
        return ds;
      };

      /** Holds the row in a transaction until `end()`. */
      const lockRow = async (ds: DuckdbDatasource) => {
        const gate = createGate();
        const updated = createGate();
        const locking = ds.transactionOrThrow(async (tx) => {
          await tx.queryOrThrow(update);
          updated.resume();
          await gate.paused;
        });
        await updated.paused;
        return async () => {
          gate.resume();
          await locking;
        };
      };

      it("runs all the concurrent writes", async ({ createManager }) => {
        const ds = await createTable(createManager(), {
          query: {
            retry: { maxAttempts: 50, baseDelayMs: 5, maxDelayMs: 5 },
          },
        });

        const results = await Promise.all(
          Array.from({ length: 30 }, () => ds.query(update))
        );

        expect(results.filter(({ error }) => error !== undefined)).toHaveLength(
          0
        );
        await expect(
          ds.queryOneOrThrow(sql`SELECT n FROM t`)
        ).resolves.toMatchObject({ data: { n: 30 } });
      });

      it("retries with the options, and reports it in the meta", async ({
        createManager,
      }) => {
        const ds = await createTable(createManager());
        const unlock = await lockRow(ds);
        const shouldRetry = vi.fn<(error: unknown) => boolean>((failure) => {
          void unlock();
          return isTransientDbError(failure);
        });

        const { data, error, meta } = await ds.query(update, {
          retry: { maxAttempts: 50, baseDelayMs: 5, shouldRetry },
        });

        expect(error).toBeUndefined();
        expect(data).toHaveLength(1);
        expect(shouldRetry.mock.calls[0]?.[0]).toBeInstanceOf(
          QErrors.QueryConflict
        );
        expect(meta.getSpansByType("sql")).toMatchObject([
          { retries: shouldRetry.mock.calls.length },
        ]);
      });

      it("releases the connection while waiting", async ({ createManager }) => {
        const manager = createManager({ maxConnections: 2 });
        const ds = await createTable(manager);
        const unlock = await lockRow(ds);
        const shouldRetry =
          vi.fn<(error: unknown) => boolean>(isTransientDbError);
        // the longest delay: 300ms, then 600ms...
        const random = vi.spyOn(Math, "random").mockReturnValue(0.999);
        onTestFinished(() => random.mockRestore());

        const retried = ds.query(update, {
          retry: { maxAttempts: 6, baseDelayMs: 300, shouldRetry },
        });
        await vi.waitFor(
          () => {
            expect(shouldRetry).toHaveBeenCalledOnce();
            // only the transaction
            expect(manager.getStats().active).toBe(1);
          },
          { interval: 5 }
        );

        await unlock();

        await expect(retried).resolves.toMatchObject({ error: undefined });
      });

      it("gives up after maxAttempts, the call wins over the default", async ({
        createManager,
      }) => {
        const shouldRetry =
          vi.fn<(error: unknown) => boolean>(isTransientDbError);
        const ds = await createTable(createManager(), {
          query: { retry: { maxAttempts: 3, baseDelayMs: 0, shouldRetry } },
        });
        const unlock = await lockRow(ds);

        const byDefault = await ds.query(update);

        expect(byDefault.error?.code).toBe("QUERY_CONFLICT");
        expect(shouldRetry).toHaveBeenCalledTimes(2);

        shouldRetry.mockClear();
        await ds.query(update, { retry: { maxAttempts: 1 } });
        await ds.query(update, { retry: false });

        expect(shouldRetry).not.toHaveBeenCalled();

        await expect(
          ds.queryOrThrow(update, { retry: { maxAttempts: 2 } })
        ).rejects.toBeInstanceOf(QErrors.QueryConflict);

        expect(shouldRetry).toHaveBeenCalledOnce();

        await unlock();
      });

      it("stops waiting when the timeout aborts", async ({ createManager }) => {
        const ds = await createTable(createManager());
        const unlock = await lockRow(ds);

        // the timeout covers all the attempts, it isn't restarted
        const { error } = await ds.query(update, {
          timeout: 50,
          retry: { maxAttempts: 1000, baseDelayMs: 20, maxDelayMs: 20 },
        });

        expect(error).toMatchObject({
          code: "ABORTED",
          cause: expect.objectContaining({ name: "TimeoutError" }),
        });

        await unlock();
      });

      it("only retries the conflicts, outside of a transaction", async ({
        createManager,
      }) => {
        const shouldRetry =
          vi.fn<(error: unknown) => boolean>(isTransientDbError);
        const retry = { baseDelayMs: 0, shouldRetry };
        const ds = await createTable(createManager());

        const failed = await ds.query(sql`SELECT * FROM missing`, { retry });

        expect(failed.error?.code).toBe("QUERY_FAILED");
        expect(shouldRetry).toHaveBeenCalledOnce();
        expect(failed.meta.getSpansByType("sql")[0]?.retries).toBeUndefined();

        shouldRetry.mockClear();
        const unlock = await lockRow(ds);
        const { error } = await ds.transaction((tx) =>
          tx.queryOrThrow(update, { retry })
        );

        expect(error?.code).toBe("TRANSACTION_CONFLICT");
        expect(shouldRetry).not.toHaveBeenCalled();

        await unlock();
      });

      it("doesn't retry in a transaction started with BEGIN", async ({
        createManager,
      }) => {
        const shouldRetry =
          vi.fn<(error: unknown) => boolean>(isTransientDbError);
        const retry = { baseDelayMs: 0, shouldRetry };
        const ds = await createTable(createManager());
        const unlock = await lockRow(ds);

        await ds.withConnection(async (conn) => {
          await conn.queryOrThrow(sql`BEGIN`);
          const { error } = await conn.query(update, { retry });

          expect(error).toMatchObject({
            code: "QUERY_FAILED",
            cause: expect.objectContaining({
              message: expect.stringContaining("Conflict on update"),
            }),
          });

          await conn.queryOrThrow(sql`ROLLBACK`);
          const streamed = conn.stream(update);

          await expect(streamed.next()).rejects.toBeInstanceOf(
            QErrors.QueryConflict
          );
        });

        expect(shouldRetry).not.toHaveBeenCalled();

        await unlock();
      });

      it("doesn't retry there either when shouldRetry accepts everything", async ({
        createManager,
        instance,
      }) => {
        const shouldRetry = vi.fn<(error: unknown) => boolean>(() => true);
        const retry = { maxAttempts: 3, baseDelayMs: 0, shouldRetry };
        const ds = await createTable(createManager());
        await ds.queryOrThrow(sql`CREATE TABLE unique_id (id INT PRIMARY KEY)`);
        const insert = sql`INSERT INTO unique_id VALUES (1)`;
        const other = await instance.connect();
        const unlock = await lockRow(ds);

        await ds.withConnection(async (conn) => {
          const queries = [
            [update, "Conflict on update"],
            [insert, "duplicate key"],
            [sql`COMMIT`, "Failed to commit"],
          ] as const;
          for (const [query, message] of queries) {
            // oxlint-disable no-await-in-loop -- one transaction at a time
            await conn.queryOrThrow(sql`BEGIN`);
            await conn.queryOrThrow(insert);
            if (message === "Failed to commit") {
              await other.run("INSERT INTO unique_id VALUES (1)");
            }
            const { error, meta } = await conn.query(query, { retry });

            // not the one of a second attempt: "Current transaction is aborted"
            expect(error?.message).toContain(message);
            expect(meta.getSpansByType("sql")[0]?.retries).toBeUndefined();

            await conn.query(sql`ROLLBACK`);
            // oxlint-enable no-await-in-loop
          }
        });
        await unlock();
        other.closeSync();

        expect(shouldRetry).not.toHaveBeenCalled();

        // out of a transaction, any error can be retried
        const { meta } = await ds.query(sql`FROM missing_table`, { retry });

        expect(meta.getSpansByType("sql")[0]?.retries).toBe(2);
      });

      it("logs a retried conflict as a warning, a failure as an error", async ({
        createManager,
      }) => {
        const error = vi.fn<Logger["error"]>();
        const warn = vi.fn<Logger["warn"]>();
        const noop = () => undefined;
        const logger = {
          debug: noop,
          info: noop,
          warn,
          error,
        } as unknown as Logger;
        const manager = createManager();
        const ds = await createTable(manager);
        const logged = new DuckdbDatasource({ connection: manager, logger });
        const unlock = await lockRow(ds);

        await logged.query(update, {
          retry: { maxAttempts: 3, baseDelayMs: 0 },
        });

        expect(warn).toHaveBeenCalledTimes(2);
        expect(error).toHaveBeenCalledOnce();

        await unlock();
        await logged.query(update, { retry: { maxAttempts: 0 }, name: "bad" });

        expect(error).toHaveBeenCalledTimes(2);
        expect(error).toHaveBeenLastCalledWith(
          'Query "{queryName}" failed: {errorMessage}',
          expect.objectContaining({ queryName: "bad" })
        );
      });

      it("returns an error for an invalid retry or timeout", async ({
        createManager,
      }) => {
        const ds = await createTable(createManager());

        const badRetry = await ds.query(update, { retry: { maxAttempts: 0 } });
        const badTimeout = await ds.query(update, {
          timeout: -1,
          retry: true,
        });

        expect(badRetry.error?.message).toContain(
          "retry.maxAttempts must be a positive integer"
        );
        expect(badTimeout.error?.message).toContain("Invalid timeout '-1'");
        expect(badRetry.meta.getSpans()).toMatchObject([
          { type: "sql", sql: "UPDATE t SET n = n + 1" },
        ]);
      });
    });

    it("describes the columns", async ({ createManager }) => {
      const ds = new DuckdbDatasource({ connection: createManager() });

      const model = await ds.getColumnModel(sql`SELECT 1::INTEGER AS id`);

      expect(model.getColumn("id")?.type).toMatchObject({ kind: "number" });
    });

    it("keeps the session state in withConnection() only", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 1 });
      const ds = new DuckdbDatasource({ connection: manager });
      const query = sql<{ id: number }>`SELECT id FROM top`;

      const rows = await ds.withConnection(async (conn) => {
        await conn.queryOrThrow(sql`CREATE TEMP TABLE top AS SELECT 1 AS id`);
        // same connection: it doesn't wait for another one
        const viaManager = await ds.queryOrThrow(query);
        const inTransaction = await ds.transactionOrThrow((tx) =>
          tx.queryOrThrow(query)
        );

        expect(ds.getConnection()).toBe(conn.getConnection());

        return [viaManager.data, inTransaction.data.data];
      });
      const after = await ds.query(query);

      expect(rows).toStrictEqual([[{ id: 1 }], [{ id: 1 }]]);
      expect(after.error?.message).toContain("top does not exist");
      expect(() => ds.getConnection()).toThrow("ds.withConnection()");
    });

    it("accepts concurrent queries on the same connection", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 1 });
      const ds = new DuckdbDatasource({ connection: manager });

      const results = await ds.withConnection(
        async (conn) =>
          await Promise.all(
            [1, 2, 3].map((id) =>
              conn.queryOneOrThrow(
                sql<{ id: number }>`SELECT ${id}::INTEGER AS id`
              )
            )
          )
      );

      expect(results.map(({ data }) => data.id)).toStrictEqual([1, 2, 3]);
    });

    it("runs withConnection() on a single connection too", async ({
      instance,
    }) => {
      const connection = await instance.connect();
      const ds = new DuckdbDatasource({ connection });

      await expect(
        ds.withConnection(async (conn) => conn.getConnection())
      ).resolves.toBe(connection);
    });
  });

  describe("close", () => {
    it("waits for the running queries and refuses the others", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 1 });
      const ds = new DuckdbDatasource({ connection: manager });
      const running = ds.query(
        sql`SELECT count(*) AS n FROM range(100000000) t(i) WHERE i % 7 = 3`
      );
      const waiting = ds.query(sql`SELECT 1`);
      await sleep(5);

      await manager.close();
      const results = await Promise.all([
        running,
        waiting,
        ds.query(sql`SELECT 1`),
      ]);

      expect(results.map(({ error }) => error?.message)).toStrictEqual([
        undefined,
        expect.stringContaining("DuckdbConnectionManager is closed"),
        expect.stringContaining("DuckdbConnectionManager is closed"),
      ]);
    });

    it("is closed by `await using`, also when the block throws", async () => {
      using instance = await DuckDBInstance.create();
      const datasources: DuckdbDatasource[] = [];
      const run = async (fail: boolean) => {
        await using manager = new DuckdbConnectionManager({ instance });
        const ds = new DuckdbDatasource({ connection: manager });
        datasources.push(ds);
        await ds.queryOrThrow(sql`SELECT 1`);
        if (fail) {
          throw new Error("oops");
        }
        return "done";
      };

      await expect(run(false)).resolves.toBe("done");
      await expect(run(true)).rejects.toThrow("oops");

      for (const ds of datasources) {
        const { error } = await ds.query(sql`SELECT 1`);

        expect(error?.message).toContain("DuckdbConnectionManager is closed");
      }
    });

    it("lets what still runs end with `await using`, up to its grace period", async ({
      instance,
    }) => {
      const run = async (query: typeof slowQuery) => {
        await using manager = new DuckdbConnectionManager({
          instance,
          closeGracePeriodMs: 300,
        });
        const running = new DuckdbDatasource({ connection: manager }).query(
          query
        );
        await sleep(5);
        // in an object: it isn't awaited by the return
        return { running };
      };
      const quick = await run(
        sql`SELECT count(*) AS n FROM range(20000000) t(i) WHERE i % 7 = 3`
      );
      const slow = await run(slowQuery);
      const results = await Promise.all([quick.running, slow.running]);

      expect(results.map(({ error }) => error?.code)).toStrictEqual([
        undefined,
        "ABORTED",
      ]);
    });

    it("doesn't wait with `await using` for a stream stopped by an error", async ({
      instance,
    }) => {
      const run = async () => {
        // the default grace period: 5 seconds
        await using manager = new DuckdbConnectionManager({ instance });
        const ds = new DuckdbDatasource({ connection: manager });
        for await (const row of ds.stream(
          sql<{ i: number }>`SELECT range AS i FROM range(1000000)`
        )) {
          throw new Error(`oops ${row.i}`);
        }
      };
      const start = Date.now();

      await expect(run()).rejects.toThrow("oops 0");
      expect(Date.now() - start).toBeLessThan(2000);
    });

    it("aborts with `await using` a stream left open, after the grace period", async ({
      instance,
    }) => {
      const run = async () => {
        await using manager = new DuckdbConnectionManager({
          instance,
          closeGracePeriodMs: 50,
        });
        const ds = new DuckdbDatasource({ connection: manager });
        const stream = ds.stream(
          sql<{ i: number }>`SELECT range AS i FROM range(1000000)`
        );
        const rows = stream[Symbol.asyncIterator]();
        await rows.next();
        return { rows, manager };
      };
      const { rows, manager } = await run();

      expect(manager.getStats().active).toBe(0);
      await expect(async () => {
        // the rows already read are still given
        for (let row = await rows.next(); row.done !== true;) {
          row = await rows.next();
        }
      }).rejects.toThrow("DuckdbConnectionManager is closed");
    });

    it("never waits longer than the grace period", async ({
      createManager,
    }) => {
      const never = async () => {
        await Promise.withResolvers<undefined>().promise;
      };
      const stuckSetup = createManager({ onConnect: never });
      const stuckCallback = createManager();
      const fromInside = createManager();
      const settingUp = Promise.allSettled([stuckSetup.acquire()]);
      const running = Promise.allSettled([
        new DuckdbDatasource({ connection: stuckCallback }).withConnection(
          never
        ),
      ]);
      await sleep(5);
      const start = performance.now();

      await Promise.all([
        stuckSetup.close({ gracePeriodMs: 30 }),
        stuckCallback.close({ gracePeriodMs: 30 }),
        new DuckdbDatasource({ connection: fromInside }).withConnection(
          async () => await fromInside.close({ gracePeriodMs: 30 })
        ),
      ]);

      expect(performance.now() - start).toBeLessThan(1000);

      const closed = {
        status: "rejected",
        reason: { name: "DuckdbManagerClosedError" },
      };

      await expect(settingUp).resolves.toMatchObject([closed]);
      await expect(running).resolves.toMatchObject([closed]);
    });

    it("counts no connection in use once closed, even when never released", async ({
      createManager,
    }) => {
      const manager = createManager();
      const { release } = await manager.acquire();
      await manager.close({ gracePeriodMs: 0 });

      expect(manager.getStats()).toMatchObject({ active: 0, waiting: 0 });
      expect(release).not.toThrow();
    });

    it("aborts right away without grace period", async ({ createManager }) => {
      const manager = createManager();
      const running = new DuckdbDatasource({ connection: manager }).query(
        slowQuery
      );
      await sleep(20);

      await manager.close({ gracePeriodMs: 0 });

      await expect(running).resolves.toMatchObject({
        error: expect.objectContaining({ code: "ABORTED" }),
      });
    });

    it("uses the grace period of the manager, the one of close() wins", async ({
      createManager,
    }) => {
      const closeWhileUsed = async (
        closeGracePeriodMs: number,
        options?: { gracePeriodMs: number }
      ) => {
        const manager = createManager({ closeGracePeriodMs });
        await manager.acquire();
        const start = performance.now();
        await manager.close(options);
        return performance.now() - start;
      };

      const [byDefault, byCall] = await Promise.all([
        closeWhileUsed(30),
        closeWhileUsed(60_000, { gracePeriodMs: 30 }),
      ]);

      expect(byDefault).toBeGreaterThan(20);
      expect(byDefault).toBeLessThan(1000);
      expect(byCall).toBeLessThan(1000);
    });

    it("refuses an infinite grace period", async ({ createManager }) => {
      const manager = createManager();

      for (const gracePeriodMs of [Infinity, Number.NaN, -1]) {
        expect(() =>
          createManager({ closeGracePeriodMs: gracePeriodMs })
        ).toThrow("closeGracePeriodMs must be a non-negative finite number");
        await expect(manager.close({ gracePeriodMs })).rejects.toThrow(
          "gracePeriodMs must be a non-negative finite number"
        );
      }
    });

    it("aborts what still runs after the grace period", async ({
      createManager,
    }) => {
      const manager = createManager({ maxConnections: 6 });
      const ds = new DuckdbDatasource({ connection: manager });
      const rows = sql`SELECT * FROM range(1000000)`;
      const own = new AbortController();
      // busy with something else when aborted: it can't be committed
      const gate = createGate();
      const busy = async () => {
        await gate.paused;
      };
      const afterClose: unknown[] = [];
      const calls = [
        ds.query(slowQuery, { signal: own.signal, retry: true }),
        ds.withConnection(async (conn) => {
          const result = await conn.query(slowQuery);
          const next = await conn.query(sql`SELECT 1`);
          afterClose.push(next.error?.code);
          return result;
        }),
        ds.transaction((tx) => tx.queryOrThrow(slowQuery)),
        // not running a query
        ds.transaction(busy),
        ds.withConnection(async (conn) => await conn.transaction(busy)),
      ];
      const paused = ds.stream(rows);
      await paused.next();
      await sleep(20);

      await manager.close({ gracePeriodMs: 20 });
      gate.resume();
      const results = await Promise.all(calls);

      const aborted = {
        code: "ABORTED",
        cause: expect.any(DuckdbManagerClosedError),
      };

      expect(results.map(({ error }) => error)).toMatchObject(
        calls.map(() => aborted)
      );
      expect(afterClose).toStrictEqual(["ABORTED"]);
      // the rows already fetched, then the error
      await expect(Array.fromAsync(paused)).rejects.toMatchObject(aborted);

      await vi.waitFor(() => {
        expect(manager.getStats().active).toBe(0);
      });
    });

    it("aborts a query that is just starting", async ({ createManager }) => {
      const ds = new DuckdbDatasource({ connection: createManager() });
      const abortEarly = async (index: number) => {
        const controller = new AbortController();
        const { error } = await ds.transaction(async (tx) => {
          await tx.queryOrThrow(sql`SELECT 1`);
          const running = tx.queryOrThrow(slowQuery, {
            signal: controller.signal,
          });
          // around the start of its execution
          for (let turn = 0; turn < index % 4; turn++) {
            await setImmediate();
          }
          controller.abort();
          await running;
        });
        return error?.cause;
      };

      for (let index = 0; index < 60; index++) {
        await expect(abortEarly(index)).resolves.toBeInstanceOf(
          QErrors.Aborted
        );
      }
    });

    it("rolls back the aborted transactions", async ({
      instance,
      createManager,
    }) => {
      const manager = createManager();
      const ds = new DuckdbDatasource({ connection: manager });
      await ds.queryOrThrow(sql`CREATE TABLE t (id INTEGER)`);
      const inserted = createGate();
      const transaction = ds.transaction(async (tx) => {
        await tx.queryOrThrow(sql`INSERT INTO t VALUES (1)`);
        inserted.resume();
        await tx.queryOrThrow(slowQuery);
      });
      await inserted.paused;

      await manager.close({ gracePeriodMs: 0 });
      const { error } = await transaction;
      const connection = await instance.connect();
      const { data } = await new DuckdbDatasource({ connection }).queryOrThrow(
        sql`SELECT * FROM t`
      );

      expect(error?.code).toBe("ABORTED");
      expect(data).toStrictEqual([]);
    });
  });
});

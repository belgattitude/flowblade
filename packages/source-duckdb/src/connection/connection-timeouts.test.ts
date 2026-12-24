import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as sleep } from "node:timers/promises";

import { DuckDBInstance } from "@duckdb/node-api";
import { it as base, describe, expect } from "vitest";

import { DuckdbConnectionManager } from "../connection-manager.ts";
import {
  DuckdbDatasource,
  getConnectionLifecycle,
  sql,
  withConnectionLock,
} from "../index.ts";

type Limits = { acquireTimeoutMs?: number; idleTimeoutMs?: number };

const it = base.extend<{
  instance: DuckDBInstance;
  /** On a single connection. */
  createSingle: (limits: Limits) => Promise<DuckdbDatasource>;
  /** On the only connection of a manager. */
  createManaged: (limits: Limits) => DuckdbDatasource;
}>({
  // eslint-disable-next-line no-empty-pattern
  instance: async ({}, use) => {
    const instance = await DuckDBInstance.create();
    await use(instance);
    instance.closeSync();
  },
  createSingle: async ({ instance }, use) => {
    await use(async (limits) => {
      const connection = await instance.connect();
      return new DuckdbDatasource({ connection, ...limits });
    });
  },
  createManaged: async ({ instance }, use) => {
    const managers: DuckdbConnectionManager[] = [];
    await use((limits) => {
      const manager = new DuckdbConnectionManager({
        instance,
        maxConnections: 1,
        ...limits,
      });
      managers.push(manager);
      return new DuckdbDatasource({ connection: manager });
    });
    await Promise.all(managers.map((m) => m.close({ gracePeriodMs: 0 })));
  },
});

const never = () => Promise.withResolvers<never>().promise;
// Captured at the top level: runs out of the transaction async context
const outside = AsyncLocalStorage.snapshot();
const one = sql<{ one: number }>`SELECT 1 AS one`;
const rows = sql<{ range: string }>`SELECT * FROM range(100000)`;

const acquireTimeout = expect.objectContaining({
  cause: expect.objectContaining({
    name: "DuckdbAcquireTimeoutError",
  }) as unknown,
}) as unknown;
const idleTimeout = expect.objectContaining({
  code: "ABORTED",
  cause: expect.objectContaining({ name: "DuckdbIdleTimeoutError" }) as unknown,
}) as unknown;

describe("connection timeouts", () => {
  describe("waiting for a single connection", () => {
    it("ends the wait of a transaction for itself", async ({
      createSingle,
    }) => {
      const ds = await createSingle({ acquireTimeoutMs: 50 });

      // the query waits for the transaction, which waits for the query
      const { data } = await ds.transaction(async () => {
        const { error } = await outside(() => ds.query(one));
        return error;
      });

      expect(data).toStrictEqual(acquireTimeout);
      await expect(ds.queryOrThrow(one)).resolves.toMatchObject({
        data: [{ one: 1 }],
      });
    });

    it("ends the wait of a query for the stream it's run by", async ({
      createSingle,
    }) => {
      const ds = await createSingle({ acquireTimeoutMs: 50 });
      const stream = ds.stream(rows);
      await stream.next();
      // waits for the stream, and the query in the loop waits behind it
      const transaction = ds.transaction(async () => "done");
      await sleep(5);
      await ds.query(one);
      await stream.return?.(undefined);

      await expect(transaction).resolves.toMatchObject({
        error: acquireTimeout,
      });
      await expect(ds.transaction(async () => "done")).resolves.toMatchObject({
        data: "done",
      });
    });

    it("goes on while a query is running", async ({ createSingle }) => {
      const ds = await createSingle({ acquireTimeoutMs: 1 });
      const events: string[] = [];
      const slow = async () => {
        await ds.queryOrThrow(
          sql`SELECT count(*) AS n FROM range(300000000) t(i) WHERE i % 7 = 3`
        );
        events.push("query");
      };
      const running = slow();
      const { error } = await ds.transaction(async () => {
        events.push("transaction");
      });
      await running;

      expect(error).toBeUndefined();
      expect(events).toStrictEqual(["query", "transaction"]);
    });
  });

  describe.for(["single", "manager"] as const)(
    "holding the connection (%s)",
    (type) => {
      it("aborts what is stuck, then gives the connection back", async ({
        createSingle,
        createManaged,
      }) => {
        const limits = { idleTimeoutMs: 50 };
        const ds =
          type === "single"
            ? await createSingle(limits)
            : createManaged(limits);
        const stream = ds.stream(rows);
        await stream.next();

        // waits for the unread stream
        const transaction = await ds.transaction(never);

        expect(transaction.error).toStrictEqual(idleTimeout);
        await expect(stream.next()).rejects.toStrictEqual(idleTimeout);
        await expect(ds.queryOrThrow(one)).resolves.toMatchObject({
          data: [{ one: 1 }],
        });
      });

      it("keeps a connection that nothing uses available", async ({
        createSingle,
        createManaged,
      }) => {
        const limits = { idleTimeoutMs: 20, acquireTimeoutMs: 1000 };
        const ds =
          type === "single"
            ? await createSingle(limits)
            : createManaged(limits);
        const readAll = () => Array.fromAsync(ds.stream(rows));
        const uses = [
          () => ds.queryOrThrow(one),
          readAll,
          () => ds.transaction(async (tx) => await tx.queryOrThrow(one)),
          // aborted while it keeps the connection
          () => ds.transaction(never),
        ];
        const results: unknown[] = [];
        for (const use of uses) {
          await use();
          // released: much longer than the limit
          await sleep(80);
          const { data } = await ds.queryOrThrow(one);
          const streamed = await readAll();
          results.push(data, streamed.length);
        }

        expect(results).toStrictEqual(
          uses.flatMap(() => [[{ one: 1 }], 100_000])
        );
      });

      it("never stops a running query", async ({
        createSingle,
        createManaged,
      }) => {
        const limits = { idleTimeoutMs: 20 };
        const ds =
          type === "single"
            ? await createSingle(limits)
            : createManaged(limits);
        const slow = sql<{
          n: string;
        }>`SELECT count(*) AS n FROM range(100000000) t(i) WHERE i % 7 = 3`;
        const { data, error } = await ds.transaction(
          async (tx) => await tx.queryOrThrow(slow)
        );
        const { data: direct } = await ds.queryOrThrow(slow);
        const streamed = await Array.fromAsync(ds.stream(slow));

        expect(error).toBeUndefined();
        expect(data?.data).toStrictEqual(direct);
        expect(streamed).toStrictEqual(direct);
      });

      it("leaves alone what is slow", async ({
        createSingle,
        createManaged,
      }) => {
        const limits = { idleTimeoutMs: 500 };
        const ds =
          type === "single"
            ? await createSingle(limits)
            : createManaged(limits);
        const work = async (query: () => Promise<unknown>) => {
          for (let i = 0; i < 15; i++) {
            await sleep(80);
            await query();
          }
          return "done";
        };
        const stream = ds.stream(rows);

        await expect(work(() => stream.next())).resolves.toBe("done");

        await stream.return?.(undefined);

        await expect(
          ds.transaction((tx) => work(() => tx.queryOrThrow(one)))
        ).resolves.toMatchObject({ data: "done" });
        await expect(
          ds.withConnection((held) =>
            withConnectionLock(held.getConnection(), () =>
              work(() => held.queryOrThrow(one))
            )
          )
        ).resolves.toBe("done");
      });
    }
  );

  it("releases withConnectionLock(), even next to other queries", async ({
    createSingle,
  }) => {
    const ds = await createSingle({ idleTimeoutMs: 100 });
    const stuck = new AbortController();
    const signals: AbortSignal[] = [];
    const locked = withConnectionLock(ds.getConnection(), async (signal) => {
      signals.push(signal);
      await never();
    });
    const others = async () => {
      while (!stuck.signal.aborted) {
        await ds.queryOrThrow(one);
        await sleep(5);
      }
    };
    const querying = others();

    await expect(locked).rejects.toMatchObject({
      name: "DuckdbIdleTimeoutError",
    });

    stuck.abort();
    await querying;

    expect(signals.map(({ aborted }) => aborted)).toStrictEqual([true]);
    await expect(ds.transaction(async () => 1)).resolves.toMatchObject({
      data: 1,
    });
  });

  it("gives back the connection of a withConnection() that never ends", async ({
    createManaged,
  }) => {
    const ds = createManaged({ idleTimeoutMs: 50 });

    await expect(ds.withConnection(never)).rejects.toMatchObject({
      name: "DuckdbIdleTimeoutError",
    });
    await expect(ds.queryOrThrow(one)).resolves.toBeDefined();
  });

  it("doesn't wait forever for what is left at the end of withConnection()", async ({
    createManaged,
  }) => {
    const ds = createManaged({});
    const left: Promise<unknown>[] = [];
    await ds.withConnection(async (held) => {
      const connection = held.getConnection();
      left.push(withConnectionLock(connection, never));
      void getConnectionLifecycle(connection).track(never());
    });

    expect(left).toHaveLength(1);
    await expect(ds.queryOrThrow(one)).resolves.toBeDefined();
  }, 15_000);

  it("rolls back an aborted transaction whatever its callback does", async ({
    createSingle,
  }) => {
    const ds = await createSingle({});
    await ds.queryOrThrow(sql`CREATE TABLE t (id INTEGER)`);
    const { error } = await ds.transaction(
      async (tx) => {
        await tx.queryOrThrow(sql`INSERT INTO t VALUES (1)`);
        const locked = withConnectionLock(tx.getConnection(), never);
        await Promise.all([locked, never()]);
      },
      { signal: AbortSignal.timeout(20) }
    );

    expect(error).toMatchObject({ code: "ABORTED" });
    await expect(ds.queryOrThrow(sql`FROM t`)).resolves.toMatchObject({
      data: [],
    });
  });

  it.for(["single", "manager"] as const)(
    "refuses the late queries of an aborted transaction callback (%s)",
    async (kind, { createSingle, createManaged }) => {
      const ds = kind === "single" ? await createSingle({}) : createManaged({});
      await ds.queryOrThrow(sql`CREATE TABLE t (id INTEGER)`);
      const controller = new AbortController();
      const insert = sql`INSERT INTO t VALUES (1)`;
      const { promise: rolledBack, resolve } = Promise.withResolvers<boolean>();
      const late = Promise.withResolvers<unknown>();
      const { error } = await ds
        .transaction(
          async () => {
            controller.abort(new Error("client left"));
            // ignores the signal
            await rolledBack;
            late.resolve(
              await Promise.all([
                ds.query(insert),
                ds.transaction(async (tx) => await tx.queryOrThrow(insert)),
                Promise.allSettled([
                  ds.stream(insert).next(),
                  ds.withConnection(
                    async (conn) => await conn.queryOrThrow(one)
                  ),
                ]),
              ])
            );
          },
          { signal: controller.signal }
        )
        .finally(() => {
          resolve(true);
        });

      expect(error?.code).toBe("ABORTED");
      await expect(late.promise).resolves.toMatchObject([
        { error: expect.objectContaining({ code: "ABORTED" }) as unknown },
        {
          error: expect.objectContaining({
            code: "TRANSACTION_FAILED",
          }) as unknown,
        },
        [{ status: "rejected" }, { status: "rejected" }],
      ]);
      // nothing was written after the rollback, and the datasource still works
      await expect(ds.queryOrThrow(sql`FROM t`)).resolves.toMatchObject({
        data: [],
      });
      await expect(ds.query(insert)).resolves.toMatchObject({
        error: undefined,
      });
    }
  );

  it("refuses the late queries of an aborted withConnection() callback", async ({
    createManaged,
  }) => {
    const ds = createManaged({ idleTimeoutMs: 50 });
    await ds.queryOrThrow(sql`CREATE TABLE t (id INTEGER)`);
    const insert = sql`INSERT INTO t VALUES (1)`;
    const { promise: ended, resolve } = Promise.withResolvers<boolean>();
    const late = Promise.withResolvers<unknown>();
    const afterwards = Promise.withResolvers<unknown>();
    const held = ds.withConnection(async () => {
      // ignores the end of its connection
      await ended;
      late.resolve(
        await Promise.all([
          ds.query(insert),
          ds.transaction(async (tx) => await tx.queryOrThrow(insert)),
          Promise.allSettled([
            ds.stream(insert).next(),
            ds.withConnection(async (conn) => await conn.queryOrThrow(insert)),
          ]),
        ])
      );
      setTimeout(() => {
        // not the callback anymore: a query like any other
        afterwards.resolve(ds.query(one));
      }, 10);
    });

    await expect(held).rejects.toMatchObject({
      name: "DuckdbIdleTimeoutError",
    });

    resolve(true);

    await expect(late.promise).resolves.toMatchObject([
      { error: expect.objectContaining({ code: "ABORTED" }) as unknown },
      {
        error: expect.objectContaining({
          code: "TRANSACTION_FAILED",
        }) as unknown,
      },
      [
        { status: "rejected", reason: { code: "ABORTED" } },
        { status: "rejected", reason: { name: "DuckdbIdleTimeoutError" } },
      ],
    ]);
    await expect(ds.queryOrThrow(sql`FROM t`)).resolves.toMatchObject({
      data: [],
    });
    await expect(afterwards.promise).resolves.toMatchObject({
      data: [{ one: 1 }],
    });
  });

  it("refuses the late queries after refuseLateQueries()", async ({
    createManaged,
  }) => {
    const ds = createManaged({});
    const ended = Promise.withResolvers<undefined>();
    const late = Promise.withResolvers<unknown>();
    const afterwards = Promise.withResolvers<unknown>();
    // ie: a library ending the connection of a callback that still runs
    await ds.withConnection(async (held) => {
      const { refuseLateQueries } = getConnectionLifecycle(
        held.getConnection()
      );
      const goOn = async () => {
        await ended.promise;
        late.resolve(await ds.query(one));
        refuseLateQueries(undefined);
        afterwards.resolve(await ds.query(one));
      };
      void goOn();
      refuseLateQueries(AbortSignal.abort(new Error("closed")));

      // it still has its connection
      await expect(ds.query(one)).resolves.toMatchObject({
        data: [{ one: 1 }],
      });
    });
    ended.resolve(undefined);

    await expect(late.promise).resolves.toMatchObject({
      error: { code: "ABORTED", cause: { message: "closed" } },
    });
    await expect(afterwards.promise).resolves.toMatchObject({
      data: [{ one: 1 }],
    });
  });

  it("refuses the late queries of a transaction in an ended withConnection()", async ({
    createManaged,
  }) => {
    const ds = createManaged({});
    await ds.queryOrThrow(sql`CREATE TABLE t (id INTEGER)`);
    const controller = new AbortController();
    const { promise: ended, resolve } = Promise.withResolvers<boolean>();
    const late = Promise.withResolvers<unknown>();
    const { error } = await ds.withConnection(
      async (conn) =>
        await conn.transaction(
          async () => {
            controller.abort(new Error("client left"));
            await ended;
            // the datasource of the manager, not the one of the callback
            late.resolve(await ds.query(sql`INSERT INTO t VALUES (1)`));
          },
          { signal: controller.signal }
        )
    );
    resolve(true);

    expect(error?.code).toBe("ABORTED");
    await expect(late.promise).resolves.toMatchObject({
      error: expect.objectContaining({ code: "ABORTED" }) as unknown,
    });
    await expect(ds.queryOrThrow(sql`FROM t`)).resolves.toMatchObject({
      data: [],
    });
  });

  it("watches the connections of a custom provider", async ({ instance }) => {
    const connection = await instance.connect();
    let released = 0;
    const ds = new DuckdbDatasource({
      connection: {
        acquire: async () => {
          return {
            connection,
            release: () => {
              released++;
            },
          };
        },
      },
    });
    // the limits belong to the connection
    const { idleTimeoutMs } = { idleTimeoutMs: 50 };
    const direct = new DuckdbDatasource({ connection, idleTimeoutMs });

    await expect(ds.withConnection(never)).rejects.toMatchObject({
      name: "DuckdbIdleTimeoutError",
    });
    expect(released).toBe(1);
    await expect(direct.queryOrThrow(one)).resolves.toBeDefined();
  });

  it.for(["acquireTimeoutMs", "idleTimeoutMs"] as const)(
    "validates %s",
    async (name, { instance }) => {
      const connection = await instance.connect();

      expect(() => new DuckdbDatasource({ connection, [name]: 0 })).toThrow(
        `${name} must be a positive number or Infinity, got 0`
      );
      expect(
        () => new DuckdbConnectionManager({ instance, [name]: Number.NaN })
      ).toThrow(RangeError);
      expect(
        () => new DuckdbDatasource({ connection, [name]: Infinity })
      ).not.toThrow();
    }
  );
});

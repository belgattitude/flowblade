import { setTimeout as sleep } from "node:timers/promises";

import { type DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import type { QMeta } from "@flowblade/core";
import { it as base, describe, expect } from "vitest";

import {
  DuckdbConnectionManager,
  type DuckdbConnectionManagerParams,
} from "../connection-manager.ts";
import {
  type DuckdbConnectionProvider,
  DuckdbDatasource,
  sql,
} from "../index.ts";

const it = base.extend<{
  instance: DuckDBInstance;
  createManager: (
    params?: Partial<DuckdbConnectionManagerParams>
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
      const manager = new DuckdbConnectionManager({
        instance,
        maxConnections: 1,
        ...params,
      });
      managers.push(manager);
      return manager;
    });
    await Promise.all(managers.map((m) => m.close({ gracePeriodMs: 0 })));
  },
});

const one = sql<{ one: number }>`SELECT 1 AS one`;
const slowQuery = sql`SELECT count(*) AS n FROM range(100000000000) t(i) WHERE i % 7 = 3`;

/** The acquire and run times of a query or a transaction. */
const getTimes = (meta: QMeta, type: "sql" | "transaction" = "sql") => {
  const [span] = meta.getSpansByType(type);
  return { acquire: span?.acquireTimeMs ?? -1, run: span?.timeMs ?? -1 };
};

const failing = (acquire: () => never): DuckdbConnectionProvider => {
  return { acquire };
};

describe("acquiring a connection", () => {
  describe("query() returns the error", () => {
    it("when it waits for too long", async ({ createManager }) => {
      const manager = createManager({ acquireTimeoutMs: 30 });
      const ds = new DuckdbDatasource({ connection: manager });
      const lease = await manager.acquire();
      const { data, error, meta } = await ds.query(one);
      lease.release();

      expect(data).toBeUndefined();
      expect(error).toMatchObject({
        code: "QUERY_FAILED",
        cause: { name: "DuckdbAcquireTimeoutError" },
      });
      // it never ran
      expect(getTimes(meta).acquire).toBeGreaterThanOrEqual(25);
      expect(getTimes(meta).run).toBe(0);
      await expect(ds.queryOrThrow(one)).resolves.toBeDefined();
    });

    it("when the manager is closed", async ({ createManager }) => {
      const manager = createManager();
      await manager.close();
      const ds = new DuckdbDatasource({ connection: manager });

      await expect(ds.query(one)).resolves.toMatchObject({
        error: {
          code: "QUERY_FAILED",
          cause: { name: "DuckdbManagerClosedError" },
        },
      });
    });

    it("when its setup fails", async ({ createManager }) => {
      const cause = new Error("unknown setting");
      let fails = true;
      const manager = createManager({
        onConnect: async () => {
          if (fails) {
            throw cause;
          }
        },
      });
      const ds = new DuckdbDatasource({ connection: manager });
      const { error } = await ds.query(one);
      fails = false;

      expect(error?.code).toBe("QUERY_FAILED");
      expect(error?.cause).toBe(cause);
      // its connection is given back
      await expect(ds.queryOrThrow(one)).resolves.toBeDefined();
    });

    it("when a provider throws", async () => {
      const cause = new Error("no connection");
      const ds = new DuckdbDatasource({
        connection: failing(() => {
          throw cause;
        }),
      });
      const { error } = await ds.query(one);

      expect(error?.code).toBe("QUERY_FAILED");
      expect(error?.cause).toBe(cause);
    });

    it("when the single connection is closed", async ({ instance }) => {
      const connection = await instance.connect();
      connection.closeSync();
      const { error } = await new DuckdbDatasource({ connection }).query(one);

      expect(error?.code).toBe("QUERY_FAILED");
    });
  });

  it("keeps the result of a query whose connection can't be released", async ({
    instance,
  }) => {
    const connection = await instance.connect();
    const ds = new DuckdbDatasource({
      connection: {
        acquire: async () => {
          return {
            connection,
            release: () => {
              throw new Error("already released");
            },
          };
        },
      },
    });

    await expect(ds.query(one)).resolves.toMatchObject({ data: [{ one: 1 }] });
  });

  describe("the timeout of a query includes the wait", () => {
    const scenarios = ["manager", "single"] as const;

    it.for(scenarios)(
      "is cancelled before it starts (%s)",
      async (type, { instance, createManager }) => {
        const connection: DuckDBConnection | DuckdbConnectionManager =
          type === "manager" ? createManager() : await instance.connect();
        const ds = new DuckdbDatasource({ connection });
        await ds.queryOrThrow(sql`CREATE TABLE t (id INTEGER)`);
        const release = Promise.withResolvers<undefined>();
        const holding = ds.transaction(async () => {
          await release.promise;
        });
        const insert = sql`INSERT INTO t VALUES (1)`;
        const stream = ds.stream(sql`INSERT INTO t VALUES (2) RETURNING id`, {
          timeout: 30,
        });
        const results = await Promise.all([
          ds.query(insert, { timeout: 30 }),
          ds.query(insert, { timeout: 30, retry: { maxRetries: 3 } }),
          ds.transaction(async (tx) => await tx.queryOrThrow(insert), {
            signal: AbortSignal.timeout(30),
          }),
        ]);

        await expect(stream.next()).rejects.toMatchObject({ code: "ABORTED" });

        const aborted = {
          error: { code: "ABORTED", cause: { name: "TimeoutError" } },
        };

        expect(results).toMatchObject([aborted, aborted, aborted]);

        release.resolve(undefined);
        await holding;

        // nothing ran later, and the connection is free
        await expect(ds.queryOrThrow(sql`FROM t`)).resolves.toMatchObject({
          data: [],
        });
      }
    );

    it.for(scenarios)(
      "gives the connection back once running (%s)",
      async (type, { instance, createManager }) => {
        const manager = createManager();
        const ds = new DuckdbDatasource({
          connection: type === "manager" ? manager : await instance.connect(),
        });
        const holding = ds.transaction(async () => {
          await sleep(100);
        });
        await sleep(5);
        const { error, meta } = await ds.query(slowQuery, { timeout: 300 });
        await holding;

        expect(error).toMatchObject({
          code: "ABORTED",
          cause: { name: "TimeoutError" },
        });

        const { acquire, run } = getTimes(meta);

        // what is left of the timeout, not 300ms more
        expect(acquire).toBeGreaterThanOrEqual(80);
        expect(run).toBeGreaterThan(0);
        await expect.poll(() => manager.getStats().active).toBe(0);
        // an exclusive use: nothing holds the connection
        await expect(ds.transaction(async () => 1)).resolves.toMatchObject({
          data: 1,
        });
      }
    );
  });

  describe("the wait is in the meta", () => {
    it("of a query, a stream and a transaction on a manager", async ({
      createManager,
    }) => {
      const manager = createManager();
      const ds = new DuckdbDatasource({ connection: manager });
      const lease = await manager.acquire();
      const waiting = Promise.all([
        ds.query(one),
        ds.transaction(async (tx) => await tx.queryOrThrow(one)),
      ]);
      await sleep(60);
      lease.release();
      const [query, transaction] = await waiting;

      expect(getTimes(query.meta).acquire).toBeGreaterThanOrEqual(50);
      expect(getTimes(query.meta).run).toBeLessThan(50);
      expect(
        getTimes(transaction.meta, "transaction").acquire
      ).toBeGreaterThanOrEqual(50);
      expect(getTimes(transaction.meta, "transaction").run).toBeLessThan(50);
      // the wait isn't part of the total
      expect(query.meta.getTotalTimeMs()).toBe(getTimes(query.meta).run);
      expect(query.meta.toJSON().spans[0]).toHaveProperty("acquireTimeMs");
    });

    it("until a transaction gave up", async ({ createManager }) => {
      const manager = createManager();
      const ds = new DuckdbDatasource({ connection: manager });
      const lease = await manager.acquire();
      const { error, meta } = await ds.transaction(async () => 1, {
        signal: AbortSignal.timeout(40),
      });
      lease.release();

      expect(error?.code).toBe("ABORTED");
      expect(getTimes(meta, "transaction").acquire).toBeGreaterThanOrEqual(30);
      expect(getTimes(meta, "transaction").run).toBeLessThan(20);
    });

    it("of the queries sharing a connection", async ({ instance }) => {
      const ds = new DuckdbDatasource({ connection: await instance.connect() });
      const [first, second] = await Promise.all([
        ds.query(
          sql`SELECT count(*) AS n FROM range(300000000) t(i) WHERE i % 7 = 3`
        ),
        ds.query(one),
      ]);

      // the second one waits for its turn, sent a bit after the first one
      expect(getTimes(second.meta).acquire).toBeGreaterThanOrEqual(
        getTimes(first.meta).run * 0.8
      );
      expect(getTimes(second.meta).run).toBeLessThanOrEqual(
        getTimes(first.meta).run
      );
    });
  });
});

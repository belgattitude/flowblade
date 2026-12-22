import { setTimeout as sleep } from "node:timers/promises";

import type { RawBuilder } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { KyselyDatasource } from "../../../src";

type Params = {
  /** With a single connection, to get in 2 seconds at most. */
  createDatasource: () => KyselyDatasource<unknown>;
  /** Create the empty `timeout_e2e (id)` table. */
  createTable: RawBuilder<unknown>;
  dropTable: RawBuilder<unknown>;
  insert: RawBuilder<unknown>;
  select: RawBuilder<{ id: number }>;
  /** Runs for 20 seconds. */
  slow: RawBuilder<unknown>;
};

/**
 * The timeout of a query includes the wait for a connection.
 */
export const defineTimeoutE2e = ({
  createDatasource,
  createTable,
  dropTable,
  insert,
  select,
  slow,
}: Params): void => {
  describe("timeout", () => {
    let ds: KyselyDatasource<unknown>;
    const timeoutError = {
      code: "ABORTED",
      cause: expect.objectContaining({ name: "TimeoutError" }) as unknown,
    };

    beforeAll(async () => {
      ds = createDatasource();
      await ds.queryOrThrow(createTable);
    });

    afterAll(async () => {
      await ds.queryOrThrow(dropTable);
      await ds.getConnection().destroy();
    });

    /** Run while the only connection is in use. */
    const whileBusy = async <T>(fn: () => Promise<T>): Promise<T> => {
      const started = Promise.withResolvers<undefined>();
      const release = Promise.withResolvers<undefined>();
      const holding = ds.transaction(async () => {
        started.resolve(undefined);
        await release.promise;
      });
      await started.promise;
      try {
        return await fn();
      } finally {
        release.resolve(undefined);
        await holding;
      }
    };

    it("should not run a query that timed out while waiting for a connection", async () => {
      const { error } = await whileBusy(() =>
        ds.query(insert, { timeout: 100 })
      );

      expect(error).toMatchObject(timeoutError);
      // on the same connection: the insert would have been run before
      await expect(ds.queryOrThrow(select)).resolves.toMatchObject({
        data: [],
      });
    });

    it("should return the error of a pool without connection in time", async () => {
      const { data, error } = await whileBusy(() => ds.query(select));

      expect(data).toBeUndefined();
      expect(error?.code).toBe("QUERY_FAILED");
      expect(error?.cause).toBeInstanceOf(Error);
    });

    it("should report the wait for a connection in the meta", async () => {
      const { data, meta } = await whileBusy(async () => {
        const waiting = ds.query(select);
        await sleep(200);
        return { waiting };
      }).then(({ waiting }) => waiting);
      const [span] = meta.getSpansByType("sql");

      expect(data).toBeDefined();
      expect(span?.acquireTimeMs).toBeGreaterThanOrEqual(190);
      expect(span?.timeMs).toBeLessThan(190);
    });

    it("should give the connection back when an aborted transaction never ends", async () => {
      const { error } = await ds.transaction(
        async (tx) => {
          await tx.queryOrThrow(insert);
          await Promise.withResolvers<never>().promise;
        },
        { signal: AbortSignal.timeout(100) }
      );
      const next = await ds.query(select);

      expect(error).toMatchObject(timeoutError);
      // rolled back
      expect(next.data).toHaveLength(0);
    });

    it("should give the connection back when a running query times out", async () => {
      const start = performance.now();
      const { error } = await ds.query(slow, {
        timeout: 200,
        inflightQueryAbortStrategy: "cancel query",
      });
      // the pool gives it in 2 seconds at most
      const next = await ds.query(select);

      expect(error).toMatchObject(timeoutError);
      expect(next.error).toBeUndefined();
      expect(performance.now() - start).toBeLessThan(10_000);
    });
  });
};

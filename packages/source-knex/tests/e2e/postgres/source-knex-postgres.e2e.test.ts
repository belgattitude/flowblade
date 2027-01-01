import { QErrors } from "@flowblade/core";
import knex from "knex";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import {
  KnexDatasource,
  type KnexTransactionDatasource,
} from "../../../src/index.ts";
import { defineSharedE2e, type Stock } from "../shared/define-shared-e2e.ts";
import { createPostgresDatasource } from "./create-postgres-datasource.ts";

const info = inject("postgres");
const ds = createPostgresDatasource(info);

/**
 * Wait until another session is blocked by the transaction. The locks are read
 * live, unlike pg_stat_activity which is cached in a transaction.
 */
const waitUntilBlocking = async (
  tx: KnexTransactionDatasource
): Promise<void> => {
  await vi.waitFor(
    async () => {
      const { data } = await tx.queryOrThrow(
        tx.queryBuilder.raw(
          "SELECT pid FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))"
        )
      );

      expect(data).not.toHaveLength(0);
    },
    { timeout: 5000, interval: 20 }
  );
};

describe("Postgres e2e", () => {
  defineSharedE2e({
    ds,
    singleConnectionDs: createPostgresDatasource(info, {
      poolMax: 1,
      acquireConnectionTimeout: 2000,
    }),
    rawWriteAffectedRows: 2,
    sleepSql: (seconds) => `select pg_sleep(${seconds})`,
  });

  type Db = KnexDatasource | KnexTransactionDatasource;
  const decrement = async (db: Db, id: number) =>
    await db.queryOrThrow(
      db.queryBuilder<Stock>("stock").where({ id }).decrement("quantity", 1)
    );
  const getQuantity = async (id: number) => {
    const { data } = await ds.queryOneOrThrow(
      ds.queryBuilder<Stock>("stock").select("quantity").where({ id })
    );
    return data.quantity;
  };

  describe("streams ended before their query", () => {
    const slow = "select pg_sleep(20)";

    it("should throw when the connection is lost", async () => {
      const single = createPostgresDatasource(info, { poolMax: 1 });
      const { data } = await single.queryOneOrThrow<
        ReturnType<typeof single.queryBuilder.raw>,
        { pid: number }[]
      >(single.queryBuilder.raw("select pg_backend_pid() as pid"));
      const lost = Array.fromAsync(
        single.stream(single.queryBuilder.raw(slow), { timeout: 10_000 })
      );
      const terminated = vi.waitFor(
        async () => {
          const { data: rows } = await ds.queryOrThrow(
            ds.queryBuilder.raw(
              "select pg_terminate_backend(pid) from pg_stat_activity where pid = ? and state = 'active' and query = ?",
              [data.pid, slow]
            )
          );

          expect(rows).toHaveLength(1);
        },
        { timeout: 5000, interval: 20 }
      );

      await expect(lost).rejects.toMatchObject({ code: "QUERY_FAILED" });

      await terminated;
      const next = await single.query(single.queryBuilder.raw("select 1 as n"));

      expect(next.data).toStrictEqual([{ n: 1 }]);

      await single.getConnection().destroy();
    });

    it("should replace the connection of a connectionPool", async () => {
      const pool = new Pool({
        connectionString: info.connectionString,
        max: 1,
      });
      const single = new KnexDatasource({
        connection: knex({ client: "pg", connectionPool: pool }),
      });
      const start = performance.now();
      const { error } = await single.query(single.queryBuilder.raw(slow), {
        timeout: 200,
      });

      expect(error?.code).toBe("ABORTED");
      await expect(
        Array.fromAsync(
          single.stream(single.queryBuilder.raw(slow), { timeout: 200 })
        )
      ).rejects.toMatchObject({ code: "ABORTED" });

      const next = await single.query(single.queryBuilder.raw("select 1 as n"));

      expect(next.data).toStrictEqual([{ n: 1 }]);
      // the queries run for 20 seconds
      expect(performance.now() - start).toBeLessThan(10_000);

      await pool.end();
    });
  });

  it("should apply the isolation level and access mode", async () => {
    const { data } = await ds.transactionOrThrow(
      async (tx) => {
        const { data: rows } = await tx.queryOrThrow<
          ReturnType<typeof tx.queryBuilder.raw>,
          { isolation: string; readOnly: string }[]
        >(
          tx.queryBuilder.raw(
            `select current_setting('transaction_isolation') as isolation,
                    current_setting('transaction_read_only') as "readOnly"`
          )
        );
        return rows[0];
      },
      { isolationLevel: "serializable", accessMode: "read only" }
    );

    expect(data).toStrictEqual({ isolation: "serializable", readOnly: "on" });

    // 25006: read only sql transaction
    const result = await ds.transaction(
      async (tx) =>
        await tx.queryOrThrow(
          tx
            .queryBuilder<Stock>("stock")
            .insert({ id: 9, name: "x", quantity: 1 })
        ),
      { accessMode: "read only" }
    );

    expect(result.error?.code).toBe("ROLLED_BACK");
    expect(result.error?.cause).toHaveProperty(
      "cause",
      expect.objectContaining({ code: "25006" })
    );
  });

  describe("conflicts", () => {
    /**
     * A repeatable read transaction updating a row changed (and committed)
     * by another transaction since its first read: 40001.
     */
    const decrementAfterConcurrentChange = async (
      tx: KnexTransactionDatasource,
      changeConcurrently: boolean
    ) => {
      // the snapshot starts with the first query
      await tx.queryOrThrow(tx.queryBuilder.raw("select 1"));
      if (changeConcurrently) {
        await decrement(ds, 1);
      }
      await decrement(tx, 1);
    };

    it("should return QUERY_CONFLICT outside of a transaction", async () => {
      const { error } = await ds.query(
        ds.queryBuilder.raw(
          "DO $$ BEGIN RAISE EXCEPTION 'conflict' USING ERRCODE = '40001'; END $$"
        )
      );

      expect(error?.code).toBe("QUERY_CONFLICT");
    });

    it("should return TRANSACTION_CONFLICT on serialization failure", async () => {
      const result = await ds.transaction(
        (tx) => decrementAfterConcurrentChange(tx, true),
        { isolationLevel: "repeatable read" }
      );

      expect(result.error?.code).toBe("TRANSACTION_CONFLICT");
      // Knex prefixes the sql to the driver message
      expect(result.error?.message).toContain(
        "could not serialize access due to concurrent update"
      );
      await expect(
        ds.transactionOrThrow(
          (tx) => decrementAfterConcurrentChange(tx, true),
          {
            isolationLevel: "repeatable read",
          }
        )
      ).rejects.toThrow(QErrors.TransactionConflict);
    });

    it("should retry the serialization failures", async () => {
      await ds.queryOrThrow(
        ds
          .queryBuilder<Stock>("stock")
          .update({ quantity: 10 })
          .where({ id: 1 })
      );
      let attempts = 0;
      const result = await ds.transaction(
        (tx) => {
          attempts++;
          return decrementAfterConcurrentChange(tx, attempts === 1);
        },
        { isolationLevel: "repeatable read", retry: { maxAttempts: 3 } }
      );

      expect(result.error).toBeUndefined();
      expect(attempts).toBe(2);
      expect(result.meta.getSpans()[0]).toMatchObject({ retries: 1 });
      // the concurrent change and the retried transaction
      await expect(getQuantity(1)).resolves.toBe(8);
    });

    it("should support what its features declare, and nothing else", async () => {
      const levels = [
        "read uncommitted",
        "read committed",
        "repeatable read",
        "serializable",
        "snapshot",
      ] as const;
      const accepted: string[] = [];
      for (const isolationLevel of levels) {
        const { error } = await ds.transaction(
          (tx) => tx.queryOrThrow(tx.queryBuilder.raw("SELECT 1 AS n")),
          { isolationLevel }
        );
        if (error === undefined) {
          accepted.push(isolationLevel);
        }
      }
      let isWriteRefused: boolean | undefined;
      await ds.transaction(
        async (tx) => {
          const { error } = await tx.query(
            tx.queryBuilder("stock").update({ quantity: 0 })
          );
          isWriteRefused = error !== undefined;
          tx.rollback();
        },
        { accessMode: "read only" }
      );

      expect(accepted).toStrictEqual(ds.features.isolationLevels);
      expect(isWriteRefused).toBe(ds.features.accessMode);
    });

    it("should retry a query chosen as the deadlock victim", async () => {
      // one statement updating the row 1, then 2
      const updateBoth = ds.queryBuilder.raw(`DO $$ BEGIN
        UPDATE stock SET quantity = quantity - 1 WHERE id = 1;
        UPDATE stock SET quantity = quantity - 1 WHERE id = 2;
      END $$`);
      const before = await getQuantity(1);
      let retried: ReturnType<typeof runUpdate> | undefined;
      const runUpdate = () =>
        ds.query(updateBoth, { retry: { baseDelayMs: 10 } });
      await ds.transactionOrThrow(async (tx) => {
        // the query detects the deadlock first (after 1s by default)
        await tx.queryOrThrow(
          tx.queryBuilder.raw("set local deadlock_timeout = '10s'")
        );
        await decrement(tx, 2);
        retried = runUpdate();
        // it holds the row 1, and waits for the row 2
        await waitUntilBlocking(tx);
        await decrement(tx, 1);
      });
      const result = await retried;

      expect(result?.error).toBeUndefined();
      // 40P01 deadlock detected
      expect(result?.meta.getSpansByType("sql")).toMatchObject([
        { retries: 1 },
      ]);
      // both the transaction and the query
      await expect(getQuantity(1)).resolves.toBe(before - 2);
    });

    it("should retry the deadlock victim", async () => {
      // two transactions locking the rows in opposite orders
      const bothLocked = Promise.withResolvers<undefined>();
      let arrived = 0;
      const lockBoth = async (
        tx: KnexTransactionDatasource,
        first: number,
        second: number,
        attempt: number
      ) => {
        // detect the deadlock quickly (default: 1s)
        await tx.queryOrThrow(
          tx.queryBuilder.raw("set local deadlock_timeout = '100ms'")
        );
        await decrement(tx, first);
        // first attempt: wait for the other transaction to hold its first lock
        // (only the deadlock victim retries, alone)
        if (attempt === 1) {
          arrived++;
          if (arrived === 2) {
            bothLocked.resolve(undefined);
          }
          await bothLocked.promise;
        }
        await decrement(tx, second);
      };
      let attemptsA = 0;
      let attemptsB = 0;
      const options = { retry: { maxAttempts: 3, baseDelayMs: 10 } };
      const [a, b] = await Promise.all([
        ds.transaction((tx) => lockBoth(tx, 1, 2, ++attemptsA), options),
        ds.transaction((tx) => lockBoth(tx, 2, 1, ++attemptsB), options),
      ]);

      expect(a.error).toBeUndefined();
      expect(b.error).toBeUndefined();

      const retries = [a, b].map(
        (result) => result.meta.getSpansByType("transaction")[0]?.retries ?? 0
      );

      expect(retries.toSorted((x, y) => x - y)).toStrictEqual([0, 1]);
    });
  });

  describe("deferred constraints and write envelopes", () => {
    beforeAll(async () => {
      await ds.getConnection().raw(
        `CREATE TABLE deferred_unique (
          id INTEGER,
          CONSTRAINT deferred_unique_id UNIQUE (id) DEFERRABLE INITIALLY DEFERRED
        )`
      );
    });

    afterAll(async () => {
      await ds.getConnection().raw("DROP TABLE IF EXISTS deferred_unique");
    });

    it("should report a COMMIT rejected by a deferred constraint", async () => {
      // the violation is only detected by COMMIT
      const result = await ds.transaction(async (tx) => {
        await tx.queryOrThrow(
          tx.queryBuilder("deferred_unique").insert([{ id: 1 }, { id: 1 }])
        );
      });

      expect(result.error).toBeDefined();
      expect(result.error?.code).not.toBe("ROLLED_BACK");

      const { data } = await ds.queryOrThrow(
        ds.queryBuilder("deferred_unique").select("id")
      );

      expect(data).toStrictEqual([]);
    });

    it("should close a stream left open when the transaction ends", async () => {
      const result = await ds.transaction(async (tx) => {
        await tx.queryOrThrow(
          tx.queryBuilder("deferred_unique").insert({ id: 20 })
        );
        const rows = tx.stream(
          tx.queryBuilder.raw("select * from generate_series(1, 100000) as n"),
          { chunkSize: 1 }
        );
        const iterator = rows[Symbol.asyncIterator]();
        await iterator.next();
        // returns without closing the iterator: COMMIT must not hang
      });

      expect(result.error).toBeUndefined();

      const { data } = await ds.queryOrThrow(
        ds.queryBuilder("deferred_unique").select("id").where({ id: 20 })
      );

      expect(data).toStrictEqual([{ id: 20 }]);

      await ds.queryOrThrow(
        ds.queryBuilder("deferred_unique").where({ id: 20 }).del()
      );
    }, 15_000);

    it("should not return the insert result envelope as a row", async () => {
      const { data, meta, error } = await ds.queryOne(
        ds.queryBuilder("deferred_unique").insert({ id: 10 })
      );

      expect(error).toBeUndefined();
      expect(data).toBeNull();
      expect(meta.getSpansByType("sql")[0]?.affectedRows).toBe(1);

      await ds.queryOrThrow(
        ds.queryBuilder("deferred_unique").where({ id: 10 }).del()
      );
    });
  });
});

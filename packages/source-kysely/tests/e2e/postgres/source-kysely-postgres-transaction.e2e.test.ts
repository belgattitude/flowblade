import { setTimeout as sleep } from "node:timers/promises";

import { sql } from "kysely";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
  vi,
} from "vitest";

import {
  type KyselyDatasource,
  type KyselyTransactionDatasource,
  QErrors,
} from "../../../src";
import {
  createPostgresDatasource,
  type PostgresE2eDb,
} from "./create-postgres-datasource.ts";

type Tx = KyselyTransactionDatasource<PostgresE2eDb>;

/**
 * Wait until another session is blocked by the transaction. The locks are read
 * live, unlike pg_stat_activity which is cached in a transaction.
 */
const waitUntilBlocking = async (
  tx: KyselyTransactionDatasource<PostgresE2eDb>
): Promise<void> => {
  await vi.waitFor(
    async () => {
      const { data } = await tx.queryOrThrow(
        sql`SELECT pid FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`
      );

      expect(data).not.toHaveLength(0);
    },
    { timeout: 5000, interval: 20 }
  );
};

describe("Postgres e2e transactions", () => {
  let ds: KyselyDatasource<PostgresE2eDb>;

  beforeAll(() => {
    ds = createPostgresDatasource(inject("postgres"));
    return async () => {
      await ds.getConnection().destroy();
    };
  });

  beforeEach(async () => {
    await ds.queryOrThrow(
      ds.queryBuilder.insertInto("stock").values([
        { id: 1, name: "apple", quantity: 10 },
        { id: 2, name: "pear", quantity: 10 },
      ])
    );
  });

  afterEach(async () => {
    await ds.queryOrThrow(ds.queryBuilder.deleteFrom("stock"));
  });

  const insert = (tx: Tx, id: number) =>
    tx.queryOrThrow(
      tx.queryBuilder
        .insertInto("stock")
        .values({ id, name: `product-${id}`, quantity: 1 })
    );

  const decrement = (tx: Tx | KyselyDatasource<PostgresE2eDb>, id: number) =>
    tx.queryOrThrow(
      tx.queryBuilder
        .updateTable("stock")
        .set((eb) => {
          return { quantity: eb("quantity", "-", 1) };
        })
        .where("id", "=", id)
    );

  const getIds = async () => {
    const { data } = await ds.queryOrThrow(
      ds.queryBuilder.selectFrom("stock").select("id").orderBy("id")
    );
    return data.map((row) => row.id);
  };

  const getQuantity = async (id: number) => {
    const { data } = await ds.queryOneOrThrow(
      ds.queryBuilder
        .selectFrom("stock")
        .select("quantity")
        .where("id", "=", id)
    );
    return data.quantity;
  };

  it("should commit the queries", async () => {
    const result = await ds.transaction(
      async (tx) => {
        await insert(tx, 3);
        await insert(tx, 4);
        const { data } = await tx.queryOrThrow(
          tx.queryBuilder.selectFrom("stock").select("id").orderBy("id")
        );
        return data.map((row) => row.id);
      },
      { name: "insertStock" }
    );

    expect(result.error).toBeUndefined();
    expect(result.data).toStrictEqual([1, 2, 3, 4]);
    await expect(getIds()).resolves.toStrictEqual([1, 2, 3, 4]);
    expect(result.meta.getSpans().map((span) => span.type)).toStrictEqual([
      "transaction",
      "sql",
      "sql",
      "sql",
    ]);
  });

  it("should report domain rollback as a typed QResult error", async () => {
    const domainError = new QErrors.DomainRollback("OUT_OF_STOCK", {
      details: { productId: 3 },
    });
    const result = await ds.transaction(async (tx) => {
      await insert(tx, 3);
      throw domainError;
    });

    expect(result.error?.code).toBe("DOMAIN_ROLLBACK");
    expect(result.error).toMatchObject({
      reason: "OUT_OF_STOCK",
      details: { productId: 3 },
    });
    expect(result.error?.cause).toBe(domainError);
    expect(result.meta.getSpans()[0]).toMatchObject({
      type: "transaction",
      status: "rolled back",
    });
    await expect(getIds()).resolves.toStrictEqual([1, 2]);
  });

  it("should roll back when a query throws", async () => {
    const result = await ds.transaction(async (tx) => {
      await insert(tx, 3);
      // unique violation
      await insert(tx, 1);
    });

    expect(result.error?.code).toBe("ROLLED_BACK");
    expect(result.error?.cause).toHaveProperty(
      "cause",
      expect.objectContaining({ code: "23505" })
    );
    await expect(getIds()).resolves.toStrictEqual([1, 2]);
  });

  it("should not commit after a failed query handled by the callback", async () => {
    let nextQueryCode: unknown;
    const result = await ds.transaction(async (tx) => {
      await insert(tx, 3);
      // never throws: handled by the callback
      await tx.query(
        tx.queryBuilder
          .insertInto("stock")
          .values({ id: 1, name: "duplicate", quantity: 1 })
      );
      // postgres aborted the transaction: any query fails, and a COMMIT
      // would silently roll back
      const { error } = await tx.query(sql`SELECT 1`);
      nextQueryCode = (error?.cause as { code?: unknown } | undefined)?.code;
    });

    // 25P02: in failed sql transaction
    expect(nextQueryCode).toBe("25P02");
    expect(result.error?.code).toBe("TRANSACTION_FAILED");
    expect(result.error?.message).toContain(
      "A query failed in the transaction, it can't be committed"
    );
    await expect(getIds()).resolves.toStrictEqual([1, 2]);
  });

  it("should roll back a PostgreSQL transaction aborted by a trigger", async () => {
    await ds.queryOrThrow(sql`
      CREATE OR REPLACE FUNCTION flowblade_test_abort_transaction()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF NEW.id = 3 THEN
          RAISE EXCEPTION 'trigger rejected stock update';
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await ds.queryOrThrow(sql`
      CREATE TRIGGER flowblade_test_abort_transaction
      BEFORE INSERT ON stock
      FOR EACH ROW
      EXECUTE FUNCTION flowblade_test_abort_transaction()
    `);
    const domainError = new QErrors.DomainRollback("STOCK_REJECTED", {
      details: { productId: 3 },
    });

    try {
      const result = await ds.transaction(async (tx) => {
        await insert(tx, 4);
        const { error } = await tx.query(
          tx.queryBuilder
            .insertInto("stock")
            .values({ id: 3, name: "trigger-rejected", quantity: 1 })
        );

        expect(error?.code).toBe("QUERY_FAILED");

        throw domainError;
      });

      // PostgreSQL marks the transaction aborted after the trigger exception,
      // but explicit ROLLBACK still succeeds; there is no SQL Server 3903 case.
      expect(result.error).toBeInstanceOf(QErrors.TransactionDomainRollback);
      expect(result.error?.cause).toBe(domainError);
      expect(result.meta.getSpans()[0]).toMatchObject({
        status: "rolled back",
      });
      await expect(getIds()).resolves.toStrictEqual([1, 2]);
    } finally {
      await ds.queryOrThrow(
        sql`DROP TRIGGER IF EXISTS flowblade_test_abort_transaction ON stock`
      );
      await ds.queryOrThrow(
        sql`DROP FUNCTION IF EXISTS flowblade_test_abort_transaction()`
      );
    }
  });

  describe("savepoint", () => {
    it("should roll back the savepoint only, the transaction goes on", async () => {
      const result = await ds.transaction(async (tx) => {
        await insert(tx, 3);
        // duplicate key: without a savepoint, postgres aborts the transaction
        const duplicate = await tx.savepoint((sp) => insert(sp, 1), {
          name: "duplicate",
        });
        await insert(tx, 4);
        return duplicate.error;
      });

      expect(result.error).toBeUndefined();
      expect(result.data).toMatchObject({ code: "ROLLED_BACK" });
      expect(result.data?.cause).toHaveProperty(
        "cause",
        expect.objectContaining({ code: "23505" })
      );
      await expect(getIds()).resolves.toStrictEqual([1, 2, 3, 4]);
      expect(
        result.meta.getSpansByType("savepoint").map((span) => span.status)
      ).toStrictEqual(["rolled back"]);
    });

    it("should release the savepoints, nested included", async () => {
      await ds.transactionOrThrow(async (tx) => {
        await tx.savepointOrThrow(async (outer) => {
          await insert(outer, 3);
          await outer.savepoint(async (inner) => {
            await insert(inner, 4);
            inner.rollback("inner only");
          });
          await insert(outer, 5);
        });
      });

      await expect(getIds()).resolves.toStrictEqual([1, 2, 3, 5]);
    });

    it("should undo a savepoint that isn't awaited, before the commit", async () => {
      const { data, error } = await ds.transaction(async (tx) => {
        const savepoint = tx.savepoint(async (sp) => {
          await insert(sp, 3);
          await sleep(20);
          sp.rollback("undo 3");
        });
        await sleep(10);
        return { savepoint: () => savepoint };
      });
      const savepoint = await data?.savepoint();

      expect(error).toBeUndefined();
      // the insert didn't fail
      expect(savepoint?.error).toMatchObject({
        code: "ROLLED_BACK",
        message: expect.stringContaining("undo 3") as unknown,
      });
      await expect(getIds()).resolves.toStrictEqual([1, 2]);
    });

    it("should go on after a savepoint undone before the one it doesn't await", async () => {
      const inserted: number[] = [];
      const { data, error } = await ds.transaction(async (tx) => {
        const outerResult = await tx.savepoint(async (outer) => {
          void outer.savepoint(async (inner) => {
            await insert(inner, 3);
            inserted.push(3);
            // it never ends
            await Promise.withResolvers<never>().promise;
          });
          await sleep(20);
          outer.rollback("undo outer");
        });
        await insert(tx, 4);
        return outerResult.error?.message;
      });

      expect(error).toBeUndefined();
      expect(inserted).toStrictEqual([3]);
      expect(data).toContain("undo outer");
      await expect(getIds()).resolves.toStrictEqual([1, 2, 4]);
    });

    it("should abort a savepoint waiting for the stream around it", async () => {
      const controller = new AbortController();
      const reason = new Error("stop");
      const { error } = await ds.transaction(
        async (tx) => {
          await insert(tx, 3);
          const rows = tx.stream(
            tx.queryBuilder.selectFrom("stock").select("id"),
            { chunkSize: 1 }
          );
          for await (const _row of rows) {
            setTimeout(() => {
              controller.abort(reason);
            }, 20);
            // the stream keeps the only connection of the transaction
            await tx.savepointOrThrow(async () => 1);
          }
        },
        { signal: controller.signal }
      );

      expect(error).toMatchObject({ code: "ABORTED", cause: reason });
      // rolled back, and the connection is given back
      await expect(getIds()).resolves.toStrictEqual([1, 2]);
      await expect(
        ds.transactionOrThrow(async (tx) => {
          await insert(tx, 4);
        })
      ).resolves.toBeDefined();
      await expect(getIds()).resolves.toStrictEqual([1, 2, 4]);
    });

    it("should keep the queries of the transaction run while a savepoint is open", async () => {
      const { data, error } = await ds.transaction(async (tx) => {
        const savepoint = tx.savepoint(async (sp) => {
          await insert(sp, 3);
          await sleep(20);
          sp.rollback("undo 3");
        });
        await sleep(5);
        // it waits for the end of the savepoint
        await insert(tx, 4);
        const result = await savepoint;
        return result.error?.message;
      });

      expect(error).toBeUndefined();
      expect(data).toContain("undo 3");
      await expect(getIds()).resolves.toStrictEqual([1, 2, 4]);
    });

    it("should roll back the released savepoints with the transaction", async () => {
      const result = await ds.transaction(async (tx) => {
        await tx.savepointOrThrow((sp) => insert(sp, 3));
        tx.rollback();
      });

      expect(result.error?.code).toBe("ROLLED_BACK");
      await expect(getIds()).resolves.toStrictEqual([1, 2]);
    });
  });

  it("should apply the isolation level and access mode", async () => {
    const { data } = await ds.transactionOrThrow(
      async (tx) => {
        const { data: rows } = await tx.queryOrThrow(
          sql<{
            isolation: string;
            readOnly: string;
          }>`SELECT current_setting('transaction_isolation') as isolation,
                    current_setting('transaction_read_only') as "readOnly"`
        );
        return rows[0];
      },
      { isolationLevel: "serializable", accessMode: "read only" }
    );

    expect(data).toStrictEqual({ isolation: "serializable", readOnly: "on" });

    // 25006: read only sql transaction
    const result = await ds.transaction((tx) => insert(tx, 3), {
      accessMode: "read only",
    });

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
      tx: Tx,
      changeConcurrently: boolean
    ) => {
      // the snapshot starts with the first query
      await tx.queryOrThrow(sql`SELECT 1`);
      if (changeConcurrently) {
        await decrement(ds, 1);
      }
      await decrement(tx, 1);
    };

    it("should return QUERY_CONFLICT outside of a transaction", async () => {
      const { error } = await ds.query(
        sql`DO $$ BEGIN RAISE EXCEPTION 'conflict' USING ERRCODE = '40001'; END $$`
      );

      expect(error?.code).toBe("QUERY_CONFLICT");
    });

    it("should return TRANSACTION_CONFLICT on serialization failure", async () => {
      const result = await ds.transaction(
        (tx) => decrementAfterConcurrentChange(tx, true),
        { isolationLevel: "repeatable read" }
      );

      expect(result.error?.code).toBe("TRANSACTION_CONFLICT");
      expect(result.error?.message).toBe(
        "could not serialize access due to concurrent update"
      );
      await expect(
        ds.transactionOrThrow(
          (tx) => decrementAfterConcurrentChange(tx, true),
          { isolationLevel: "repeatable read" }
        )
      ).rejects.toThrow(QErrors.TransactionConflict);
      await expect(getQuantity(1)).resolves.toBe(8);
    });

    it("should retry the serialization failures", async () => {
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
          (tx) => tx.queryOrThrow(sql`SELECT 1 AS n`),
          { isolationLevel }
        );
        if (error === undefined) {
          accepted.push(isolationLevel);
        }
      }
      let isWriteRefused: boolean | undefined;
      await ds.transaction(
        async (tx) => {
          const { error } = await tx.query(sql`UPDATE stock SET quantity = 0`);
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
      const updateBoth = sql`DO $$ BEGIN
        UPDATE stock SET quantity = quantity - 1 WHERE id = 1;
        UPDATE stock SET quantity = quantity - 1 WHERE id = 2;
      END $$`;
      let retried: ReturnType<typeof runUpdate> | undefined;
      const runUpdate = () =>
        ds.query(updateBoth, { retry: { baseDelayMs: 10 } });
      await ds.transactionOrThrow(async (tx) => {
        // the query detects the deadlock first (after 1s by default)
        await tx.queryOrThrow(sql`SET LOCAL deadlock_timeout = '10s'`);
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
      await expect(getQuantity(1)).resolves.toBe(8);
      await expect(getQuantity(2)).resolves.toBe(8);
    });

    it("should retry the deadlock victim", async () => {
      // two transactions locking the rows in opposite orders
      const lockBoth = async (tx: Tx, first: number, second: number) => {
        // detect the deadlock quickly (default: 1s)
        await tx.queryOrThrow(sql`SET LOCAL deadlock_timeout = '100ms'`);
        await decrement(tx, first);
        await sleep(100);
        await decrement(tx, second);
      };
      const options = { retry: { maxAttempts: 3, baseDelayMs: 10 } };
      const [a, b] = await Promise.all([
        ds.transaction((tx) => lockBoth(tx, 1, 2), options),
        ds.transaction((tx) => lockBoth(tx, 2, 1), options),
      ]);

      expect(a.error).toBeUndefined();
      expect(b.error).toBeUndefined();

      // the victim retried: 40P01 deadlock detected
      const retries = [a, b].map(
        (result) => result.meta.getSpansByType("transaction")[0]?.retries ?? 0
      );

      expect(retries.toSorted((x, y) => x - y)).toStrictEqual([0, 1]);
      await expect(getQuantity(1)).resolves.toBe(8);
      await expect(getQuantity(2)).resolves.toBe(8);
    });
  });

  it("should abort a running transaction and roll it back", async () => {
    const result = await ds.transaction(
      async (tx) => {
        await insert(tx, 3);
        await tx.queryOrThrow(sql`SELECT pg_sleep(5)`, {
          inflightQueryAbortStrategy: "cancel query",
        });
      },
      { signal: AbortSignal.timeout(200) }
    );

    expect(result.error?.code).toBe("ABORTED");
    expect(result.meta.getSpans()[0]).toMatchObject({ status: "rolled back" });
    await expect(getIds()).resolves.toStrictEqual([1, 2]);
  });

  // the only connection of the pool, asked for by the cancellation as well
  it.for([
    { inflightQueryAbortStrategy: "cancel query", maxMs: 1800 },
    { inflightQueryAbortStrategy: "ignore query", maxMs: 5000 },
  ] as const)(
    "should give the connection back after an aborted query with '$inflightQueryAbortStrategy'",
    async ({ inflightQueryAbortStrategy, maxMs }) => {
      const own = createPostgresDatasource(inject("postgres"), { max: 1 });
      const start = Date.now();
      const result = await own.transaction(async (tx) => {
        await insert(tx, 3);
        await tx.queryOrThrow(sql`SELECT pg_sleep(2)`, {
          timeout: 200,
          inflightQueryAbortStrategy,
        });
      });
      const elapsedMs = Date.now() - start;
      const next = await own.query(sql`SELECT 1 AS ok`, { timeout: 4000 });

      expect(result.error?.code).toBe("ROLLED_BACK");
      expect(next.error).toBeUndefined();
      await expect(getIds()).resolves.toStrictEqual([1, 2]);
      // the query runs for 2 seconds
      expect(elapsedMs).toBeLessThan(maxMs);

      await own.getConnection().destroy();
    }
  );
});

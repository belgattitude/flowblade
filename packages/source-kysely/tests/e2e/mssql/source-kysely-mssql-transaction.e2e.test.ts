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
import { createMssqlDatasource } from "./create-mssql-datasource.ts";
import type { mssqlE2eDb } from "./get-mssql-e2e-migrations.ts";

// ids out of the seeded data range, deleted after each test
const firstId = 100_000;

/**
 * Wait until another session is blocked by the transaction.
 */
const waitUntilBlocking = async (
  tx: KyselyTransactionDatasource<mssqlE2eDb>
): Promise<void> => {
  await vi.waitFor(
    async () => {
      const { data } = await tx.queryOrThrow(
        sql`SELECT session_id FROM sys.dm_exec_requests WHERE blocking_session_id = @@SPID`
      );

      expect(data).not.toHaveLength(0);
    },
    { timeout: 5000, interval: 20 }
  );
};

describe("MSSQL e2e transactions", () => {
  let ds: KyselyDatasource<mssqlE2eDb>;

  beforeAll(() => {
    ds = createMssqlDatasource<mssqlE2eDb>(inject("mssql"));
    return async () => {
      await ds.getConnection().destroy();
    };
  });

  afterEach(async () => {
    await ds.queryOrThrow(
      ds.queryBuilder.deleteFrom("TestTableLinked").where("id", ">=", firstId)
    );
  });

  const insertLinked = (
    tx: KyselyTransactionDatasource<mssqlE2eDb>,
    id: number
  ) =>
    tx.queryOrThrow(
      tx.queryBuilder
        .insertInto("TestTableLinked")
        .values({ id, name: `linked-${id}`, test_table_id: 1 })
    );

  const getLinkedIds = async () => {
    const { data } = await ds.queryOrThrow(
      ds.queryBuilder
        .selectFrom("TestTableLinked")
        .select("id")
        .where("id", ">=", firstId)
        .orderBy("id")
    );
    return data.map((row) => row.id);
  };

  it("should commit the queries", async () => {
    const result = await ds.transaction(
      async (tx) => {
        await insertLinked(tx, firstId);
        await insertLinked(tx, firstId + 1);
        // reads its own writes
        const { data } = await tx.queryOneOrThrow(
          tx.queryBuilder
            .selectFrom("TestTableLinked")
            .select((eb) => eb.fn.countAll<number>().as("count"))
            .where("id", ">=", firstId)
        );
        return data.count;
      },
      { name: "insertLinked", isolationLevel: "serializable" }
    );

    expect(result.error).toBeUndefined();
    expect(result.data).toBe(2);
    await expect(getLinkedIds()).resolves.toStrictEqual([firstId, firstId + 1]);
    expect(result.meta.getSpans().map((span) => span.type)).toStrictEqual([
      "transaction",
      "sql",
      "sql",
      "sql",
    ]);
    expect(result.meta.getSpans()[0]).toMatchObject({
      status: "committed",
      isolationLevel: "serializable",
    });
  });

  it("should report domain rollback as a typed QResult error", async () => {
    const domainError = new QErrors.DomainRollback("OUT_OF_STOCK", {
      details: { productId: firstId },
    });
    const result = await ds.transaction(async (tx) => {
      await insertLinked(tx, firstId);
      throw domainError;
    });

    expect(result.error?.code).toBe("DOMAIN_ROLLBACK");

    if (result.error?.code !== "DOMAIN_ROLLBACK") {
      throw new Error("Expected a domain rollback");
    }

    expect(result.error.reason).toBe("OUT_OF_STOCK");
    expect(result.error.details).toStrictEqual({ productId: firstId });
    expect(result.error.cause).toBe(domainError);
    expect(result.meta.getSpans()[0]).toMatchObject({
      type: "transaction",
      status: "rolled back",
    });
    await expect(getLinkedIds()).resolves.toStrictEqual([]);
  });

  it("should roll back when a query fails", async () => {
    const result = await ds.transaction(async (tx) => {
      await insertLinked(tx, firstId);
      // primary key violation
      await insertLinked(tx, firstId);
    });

    expect(result.error?.code).toBe("ROLLED_BACK");
    expect(result.error?.cause).toBeInstanceOf(QErrors.QueryFailed);
    // 2627: violation of primary key constraint
    expect(result.error?.cause).toHaveProperty(
      "cause",
      expect.objectContaining({ number: 2627 })
    );
    await expect(getLinkedIds()).resolves.toStrictEqual([]);
  });

  it("should not commit after a failed query handled by the callback", async () => {
    const result = await ds.transaction(async (tx) => {
      await insertLinked(tx, firstId);
      // primary key violation, doesn't abort a sql server transaction
      const { error } = await tx.query(
        tx.queryBuilder
          .insertInto("TestTableLinked")
          .values({ id: firstId, name: "duplicate", test_table_id: 1 })
      );
      return error?.code;
    });

    expect(result.error?.code).toBe("TRANSACTION_FAILED");
    expect(result.error?.cause).toHaveProperty("number", 2627);
    await expect(getLinkedIds()).resolves.toStrictEqual([]);
  });

  it("should commit after a handled failed query with onFailedQuery commit", async () => {
    const result = await ds.transaction(
      async (tx) => {
        await insertLinked(tx, firstId);
        // primary key violation: doesn't abort a sql server transaction
        const { error } = await tx.query(
          tx.queryBuilder
            .insertInto("TestTableLinked")
            .values({ id: firstId, name: "duplicate", test_table_id: 1 })
        );
        await insertLinked(tx, firstId + 1);
        return error?.code;
      },
      { onFailedQuery: "commit" }
    );

    expect(result.error).toBeUndefined();
    expect(result.data).toBe("QUERY_FAILED");
    await expect(getLinkedIds()).resolves.toStrictEqual([firstId, firstId + 1]);
  });

  it("should roll back the savepoint only, the transaction goes on", async () => {
    const result = await ds.transaction(async (tx) => {
      await insertLinked(tx, firstId);
      const duplicate = await tx.savepoint(async (sp) => {
        await insertLinked(sp, firstId + 1);
        // primary key violation
        await insertLinked(sp, firstId);
      });
      await insertLinked(tx, firstId + 2);
      return duplicate.error?.code;
    });

    expect(result.error).toBeUndefined();
    expect(result.data).toBe("ROLLED_BACK");
    // the savepoint inserts are rolled back, firstId + 1 included
    await expect(getLinkedIds()).resolves.toStrictEqual([firstId, firstId + 2]);
  });

  it("should release the savepoint (no RELEASE on sql server)", async () => {
    await ds.transactionOrThrow(async (tx) => {
      await tx.savepointOrThrow((sp) => insertLinked(sp, firstId));
      await insertLinked(tx, firstId + 1);
    });

    await expect(getLinkedIds()).resolves.toStrictEqual([firstId, firstId + 1]);
  });

  it("should roll back with tx.rollback()", async () => {
    await expect(
      ds.transactionOrThrow(async (tx) => {
        await insertLinked(tx, firstId);
        tx.rollback("changed my mind");
      })
    ).rejects.toThrow(new QErrors.RolledBack("changed my mind"));
    await expect(getLinkedIds()).resolves.toStrictEqual([]);
  });

  it("should stream in the transaction", async () => {
    const { data: names, meta } = await ds.transactionOrThrow(async (tx) => {
      await insertLinked(tx, firstId);
      const rows: string[] = [];
      // built with the parent datasource: still streamed in the transaction
      // (sees the uncommitted insert)
      for await (const row of tx.stream(
        ds.queryBuilder
          .selectFrom("TestTableLinked")
          .select("name")
          .where("id", ">=", firstId)
      )) {
        rows.push(row.name);
      }
      return rows;
    });

    expect(names).toStrictEqual([`linked-${firstId}`]);
    // the insert and the stream
    expect(meta.getSpans().map((span) => span.type)).toStrictEqual([
      "transaction",
      "sql",
      "sql",
    ]);
    expect(meta.getSpansByType("sql")[1]).toMatchObject({ affectedRows: 1 });
  });

  it("should apply the isolation level", async () => {
    // sys.dm_exec_sessions: 1 = read uncommitted, 2 = read committed, 4 = serializable
    const getLevel = (tx: KyselyTransactionDatasource<mssqlE2eDb>) =>
      tx.queryOneOrThrow(
        sql<{ level: number }>`SELECT transaction_isolation_level as level
          FROM sys.dm_exec_sessions WHERE session_id = @@SPID`
      );
    const levels = await Promise.all(
      (["read uncommitted", "serializable"] as const).map(
        async (isolationLevel) => {
          const { data } = await ds.transactionOrThrow(
            async (tx) => {
              const { data: row } = await getLevel(tx);
              return row.level;
            },
            { isolationLevel }
          );
          return data;
        }
      )
    );

    expect(levels).toStrictEqual([1, 4]);
  });

  // the only connection of the pool, asked for by the cancellation as well
  it.for([
    { inflightQueryAbortStrategy: "cancel query", maxMs: 1800 },
    { inflightQueryAbortStrategy: "ignore query", maxMs: 5000 },
  ] as const)(
    "should give the connection back after an aborted query with '$inflightQueryAbortStrategy'",
    async ({ inflightQueryAbortStrategy, maxMs }) => {
      const own = createMssqlDatasource<mssqlE2eDb>(inject("mssql"), {
        max: 1,
      });
      const start = Date.now();
      const result = await own.transaction(async (tx) => {
        await insertLinked(tx, firstId);
        await tx.queryOrThrow(sql`WAITFOR DELAY '00:00:02'; SELECT 1 AS one`, {
          timeout: 200,
          inflightQueryAbortStrategy,
        });
      });
      const elapsedMs = Date.now() - start;
      const next = await own.query(sql`SELECT 1 AS ok`, { timeout: 4000 });

      expect(result.error?.code).toBe("ROLLED_BACK");
      expect(next.error).toBeUndefined();
      await expect(getLinkedIds()).resolves.toStrictEqual([]);
      // the query runs for 2 seconds
      expect(elapsedMs).toBeLessThan(maxMs);

      await own.getConnection().destroy();
    }
  );

  describe("conflicts", () => {
    beforeAll(async () => {
      // already on for the master database
      await ds.queryOrThrow(sql`
        DECLARE @alter NVARCHAR(MAX) = 'ALTER DATABASE ' + QUOTENAME(DB_NAME()) + ' SET ALLOW_SNAPSHOT_ISOLATION ON';
        IF (SELECT snapshot_isolation_state FROM sys.databases WHERE name = DB_NAME()) = 0
          EXEC(@alter);
      `);
    });

    /**
     * A snapshot transaction updating a row changed (and committed) by
     * another transaction since its first read: SQL Server error 3960.
     */
    const updateAfterConcurrentChange =
      (
        tx: KyselyTransactionDatasource<mssqlE2eDb>,
        changeConcurrently: boolean
      ) =>
      async () => {
        // the snapshot starts with the first read
        await tx.queryOrThrow(
          tx.queryBuilder
            .selectFrom("TestTableLinked")
            .select("name")
            .where("id", "=", firstId)
        );
        if (changeConcurrently) {
          await ds.queryOrThrow(
            ds.queryBuilder
              .updateTable("TestTableLinked")
              .set({ name: "concurrent" })
              .where("id", "=", firstId)
          );
        }
        await tx.queryOrThrow(
          tx.queryBuilder
            .updateTable("TestTableLinked")
            .set({ name: "transaction" })
            .where("id", "=", firstId)
        );
      };

    const getName = async () => {
      const { data } = await ds.queryOneOrThrow(
        ds.queryBuilder
          .selectFrom("TestTableLinked")
          .select("name")
          .where("id", "=", firstId)
      );
      return data.name;
    };

    beforeEach(async () => {
      await ds.queryOrThrow(
        ds.queryBuilder
          .insertInto("TestTableLinked")
          .values({ id: firstId, name: "initial", test_table_id: 1 })
      );
    });

    it("should return TRANSACTION_CONFLICT", async () => {
      const result = await ds.transaction(
        (tx) => updateAfterConcurrentChange(tx, true)(),
        { isolationLevel: "snapshot" }
      );

      expect(result.error?.code).toBe("TRANSACTION_CONFLICT");
      expect(result.error?.cause).toBeInstanceOf(QErrors.QueryFailed);
      // 3960: snapshot isolation update conflict
      expect(result.error?.cause).toHaveProperty(
        "cause",
        expect.objectContaining({ number: 3960 })
      );
      await expect(getName()).resolves.toBe("concurrent");
    });

    it("should retry the conflicting transaction", async () => {
      let attempts = 0;
      const result = await ds.transaction(
        (tx) => {
          attempts++;
          return updateAfterConcurrentChange(tx, attempts === 1)();
        },
        {
          isolationLevel: "snapshot",
          retry: { maxAttempts: 3, baseDelayMs: 0 },
        }
      );

      expect(result.error).toBeUndefined();
      expect(attempts).toBe(2);
      expect(result.meta.getSpans()[0]).toMatchObject({
        status: "committed",
        retries: 1,
      });
      await expect(getName()).resolves.toBe("transaction");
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
          const { error } = await tx.query(
            sql`UPDATE TestTableLinked SET name = 'read only'`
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
      await ds.transactionOrThrow((tx) => insertLinked(tx, firstId + 1));
      const rename = (
        tx: KyselyTransactionDatasource<mssqlE2eDb>,
        id: number
      ) =>
        tx.queryOrThrow(
          tx.queryBuilder
            .updateTable("TestTableLinked")
            .set({ name: "transaction" })
            .where("id", "=", id)
        );
      let retried: ReturnType<typeof runUpdate> | undefined;
      // one statement updating both rows, in the order of the primary key
      const runUpdate = () =>
        ds.query(
          ds.queryBuilder
            .updateTable("TestTableLinked")
            .set({ name: "query" })
            .where("id", ">=", firstId),
          { retry: { baseDelayMs: 10 } }
        );
      await ds.transactionOrThrow(async (tx) => {
        await tx.queryOrThrow(sql`SET DEADLOCK_PRIORITY HIGH`);
        await rename(tx, firstId + 1);
        retried = runUpdate();
        // it holds the first row, and waits for the second one
        await waitUntilBlocking(tx);
        await rename(tx, firstId);
        await tx.queryOrThrow(sql`SET DEADLOCK_PRIORITY NORMAL`);
      });
      const result = await retried;

      expect(result?.error).toBeUndefined();
      // 1205: deadlock victim
      expect(result?.meta.getSpansByType("sql")).toMatchObject([
        { retries: 1 },
      ]);
      await expect(getName()).resolves.toBe("query");
    });
  });
});

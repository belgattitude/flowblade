import { afterAll, describe, expect, inject, it, vi } from "vitest";

import type { KnexTransactionDatasource } from "../../../src/index.ts";
import { defineSharedE2e, type Stock } from "../shared/define-shared-e2e.ts";
import { createMssqlDatasource } from "./create-mssql-datasource.ts";

const info = inject("mssql");
const ds = createMssqlDatasource(info);

/**
 * Wait until another session is blocked by the transaction.
 */
const waitUntilBlocking = async (
  tx: KnexTransactionDatasource
): Promise<void> => {
  await vi.waitFor(
    async () => {
      const { data } = await tx.queryOrThrow(
        tx.queryBuilder.raw(
          "SELECT session_id FROM sys.dm_exec_requests WHERE blocking_session_id = @@SPID"
        )
      );

      expect(data).not.toHaveLength(0);
    },
    { timeout: 5000, interval: 20 }
  );
};

describe("MSSQL e2e", () => {
  defineSharedE2e({
    ds,
    singleConnectionDs: createMssqlDatasource(info, {
      poolMax: 1,
      acquireConnectionTimeout: 2000,
    }),
    rawWriteAffectedRows: 0,
    sleepSql: (seconds) =>
      `WAITFOR DELAY '00:00:${String(seconds).padStart(2, "0")}'`,
  });

  it("should apply the isolation level", async () => {
    // sys.dm_exec_sessions: 1 = read uncommitted, 4 = serializable
    const getLevel = async (
      isolationLevel: "read uncommitted" | "serializable"
    ) => {
      const { data } = await ds.transactionOrThrow(
        async (tx) => {
          const { data: row } = await tx.queryOneOrThrow<
            ReturnType<typeof tx.queryBuilder.raw>,
            { level: number }[]
          >(
            tx.queryBuilder.raw(
              "select transaction_isolation_level as level from sys.dm_exec_sessions where session_id = @@SPID"
            )
          );
          return row.level;
        },
        { isolationLevel }
      );
      return data;
    };

    await expect(getLevel("read uncommitted")).resolves.toBe(1);
    await expect(getLevel("serializable")).resolves.toBe(4);
  });

  describe("streams ended before their request", () => {
    const single = createMssqlDatasource(info, {
      poolMax: 1,
      acquireConnectionTimeout: 5000,
    });
    const slow = "select 1 as id; waitfor delay '00:00:20'";
    const many =
      "select top 2000000 a.object_id as id from sys.all_objects a cross join sys.all_objects b cross join sys.all_objects c";
    const next = single.queryBuilder.raw("select @@trancount as trancount");

    const readOne = async (rows: AsyncIterable<unknown>): Promise<void> => {
      for await (const _row of rows) {
        break;
      }
    };

    afterAll(async () => {
      await single.getConnection().destroy();
    });

    it("should give the connection back once the request is cancelled", async () => {
      const aborted = Array.fromAsync(
        single.stream(single.queryBuilder.raw(slow), { timeout: 200 })
      );

      await expect(aborted).rejects.toMatchObject({ code: "ABORTED" });

      const afterTimeout = await single.query(next, { timeout: 4000 });

      await readOne(single.stream(single.queryBuilder.raw(many)));
      const afterBreak = await single.query(next, { timeout: 4000 });

      expect(afterTimeout.data).toStrictEqual([{ trancount: 0 }]);
      expect(afterBreak.data).toStrictEqual([{ trancount: 0 }]);
    });

    it("should keep the connection of a transaction usable", async () => {
      const left = await single.transaction(async (tx) => {
        await readOne(tx.stream(single.queryBuilder.raw(many)));
        const { data } = await tx.queryOrThrow(next, { timeout: 4000 });
        return data;
      });
      const timedOut = await single.transaction(async (tx) => {
        await Array.fromAsync(
          tx.stream(single.queryBuilder.raw(slow), { timeout: 200 })
        );
      });
      const afterwards = await single.query(next, { timeout: 4000 });

      expect(left.data).toStrictEqual([{ trancount: 1 }]);
      expect(timedOut.error?.cause).toMatchObject({ code: "ABORTED" });
      expect(afterwards.data).toStrictEqual([{ trancount: 0 }]);
    });
  });

  describe("conflicts", () => {
    /**
     * A snapshot transaction updating a row changed (and committed) by
     * another transaction since its first read: SQL Server error 3960.
     */
    const updateAfterConcurrentChange = async (
      tx: KnexTransactionDatasource,
      changeConcurrently: boolean
    ) => {
      // the snapshot starts with the first read
      await tx.queryOrThrow(
        tx.queryBuilder<Stock>("stock").select("name").where({ id: 1 })
      );
      if (changeConcurrently) {
        await ds.queryOrThrow(
          ds
            .queryBuilder<Stock>("stock")
            .update({ name: "concurrent" })
            .where({ id: 1 })
        );
      }
      await tx.queryOrThrow(
        tx
          .queryBuilder<Stock>("stock")
          .update({ name: "transaction" })
          .where({ id: 1 })
      );
    };

    const getName = async () => {
      const { data } = await ds.queryOneOrThrow(
        ds.queryBuilder<Stock>("stock").select("name").where({ id: 1 })
      );
      return data.name;
    };

    it("should return TRANSACTION_CONFLICT", async () => {
      await ds.queryOrThrow(
        ds.queryBuilder.raw(`
          DECLARE @alter NVARCHAR(MAX) = 'ALTER DATABASE ' + QUOTENAME(DB_NAME()) + ' SET ALLOW_SNAPSHOT_ISOLATION ON';
          IF (SELECT snapshot_isolation_state FROM sys.databases WHERE name = DB_NAME()) = 0
            EXEC(@alter);
        `)
      );
      const result = await ds.transaction(
        (tx) => updateAfterConcurrentChange(tx, true),
        { isolationLevel: "snapshot" }
      );

      expect(result.error?.code).toBe("TRANSACTION_CONFLICT");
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
          return updateAfterConcurrentChange(tx, attempts === 1);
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
            tx.queryBuilder("stock").update({ name: "read only" })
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
      const rename = (tx: KnexTransactionDatasource, id: number) =>
        tx.queryOrThrow(
          tx
            .queryBuilder<Stock>("stock")
            .update({ name: "transaction" })
            .where({ id })
        );
      let retried: ReturnType<typeof runUpdate> | undefined;
      // one statement updating both rows, in the order of the primary key
      const runUpdate = () =>
        ds.query(
          ds
            .queryBuilder<Stock>("stock")
            .update({ name: "query" })
            .where("id", "<=", 2),
          { retry: { baseDelayMs: 10 } }
        );
      await ds.transactionOrThrow(async (tx) => {
        await tx.queryOrThrow(
          tx.queryBuilder.raw("SET DEADLOCK_PRIORITY HIGH")
        );
        await rename(tx, 2);
        retried = runUpdate();
        // it holds the first row, and waits for the second one
        await waitUntilBlocking(tx);
        await rename(tx, 1);
        await tx.queryOrThrow(
          tx.queryBuilder.raw("SET DEADLOCK_PRIORITY NORMAL")
        );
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

import { setTimeout as sleep } from "node:timers/promises";

import { QErrors } from "@flowblade/core";
import knex, { type Knex } from "knex";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  KnexDatasource,
  type KnexDatasourceDefaultOptions,
  type KnexQuery,
} from "./knex-datasource.ts";

let db: Knex;
let ds: KnexDatasource;

const countBrands = async (): Promise<number> => {
  const { data } = await ds.queryOrThrow(ds.queryBuilder("brand").select("id"));
  return data.length;
};

describe("KnexDatasource transactions", () => {
  beforeEach(async () => {
    db = knex({
      client: "better-sqlite3",
      connection: { filename: ":memory:" },
      useNullAsDefault: true,
      // a single connection: a query escaping its transaction would hang
      pool: { min: 1, max: 1 },
    });
    await db.raw(
      "create table brand (id integer primary key, name text not null unique)"
    );
    ds = new KnexDatasource({ connection: db });
  });

  afterEach(async () => {
    await db.destroy();
  });

  describe("features", () => {
    it("should tell that the transactions can't be nested", async () => {
      const { data: features } = await ds.transactionOrThrow((tx) =>
        Promise.resolve(tx.features)
      );

      expect(features).toMatchObject({
        transactions: false,
        savepoints: true,
        queryRetry: false,
      });
    });
  });

  describe("transaction", () => {
    it("should commit when the callback resolves", async () => {
      const { data, error, meta } = await ds.transaction(
        async (tx) => {
          await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "a" }));
          await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "b" }));
          return "done";
        },
        { name: "createBrands" }
      );

      expect(error).toBeUndefined();
      expect(data).toBe("done");
      expect(meta.name).toBe("createBrands");
      await expect(countBrands()).resolves.toBe(2);
    });

    it("should run the queries built with the parent builder in the transaction", async () => {
      const { error } = await ds.transaction(async (tx) => {
        // built with the datasource, not the transaction: must not deadlock
        // on the single connection and must be rolled back
        await tx.queryOrThrow(ds.queryBuilder("brand").insert({ name: "a" }));
        tx.rollback("nope");
      });

      expect(error?.code).toBe("ROLLED_BACK");
      await expect(countBrands()).resolves.toBe(0);
    });

    it("should not rebind the query of the caller to the transaction", async () => {
      const builder = ds.queryBuilder("brand").select("name");
      const raw = ds.queryBuilder.raw("select name from brand");
      await ds.transactionOrThrow(async (tx) => {
        await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "a" }));
        const { data } = await tx.queryOrThrow(builder);
        const { data: rawData } = await tx.queryOrThrow(raw);

        expect(data).toStrictEqual([{ name: "a" }]);
        expect(rawData).toStrictEqual([{ name: "a" }]);
      });
      // the transaction is completed: the queries still run on the parent
      const { data } = await ds.queryOrThrow(builder);
      const { data: rawData } = await ds.queryOrThrow(raw);

      expect(data).toStrictEqual([{ name: "a" }]);
      expect(rawData).toStrictEqual([{ name: "a" }]);
    });

    it("should close a stream left open when the transaction ends", async () => {
      await db("brand").insert([{ name: "x" }, { name: "y" }, { name: "z" }]);
      const result = await ds.transaction(async (tx) => {
        const rows = tx.stream(tx.queryBuilder("brand").select("name"));
        const iterator = rows[Symbol.asyncIterator]();
        const first = await iterator.next();
        await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "w" }));
        // returns without closing the iterator
        return first.value as { name: string };
      });

      expect(result.error).toBeUndefined();

      // the transaction is committed and the (single) connection released
      const { data } = await ds.queryOrThrow(
        ds.queryBuilder("brand").select("name").where({ name: "w" })
      );

      expect(data).toStrictEqual([{ name: "w" }]);
    });

    it("should read its own writes", async () => {
      const { data } = await ds.transactionOrThrow(async (tx) => {
        await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "a" }));
        const { data: rows } = await tx.queryOrThrow(
          tx.queryBuilder("brand").select("name")
        );
        return rows as { name: string }[];
      });

      expect(data).toStrictEqual([{ name: "a" }]);
    });

    it("should roll back with tx.rollback()", async () => {
      const result = await ds.transaction(async (tx) => {
        await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "a" }));
        return tx.rollback("changed my mind");
      });

      expect(result.error?.code).toBe("ROLLED_BACK");
      await expect(countBrands()).resolves.toBe(0);
    });

    it("should roll back when the callback throws", async () => {
      const result = await ds.transaction(async (tx) => {
        await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "a" }));
        throw new Error("boom");
      });

      expect(result.error?.code).toBe("ROLLED_BACK");
      expect(result.error?.message).toContain("boom");
      expect(result.error?.cause).toStrictEqual(new Error("boom"));
      await expect(countBrands()).resolves.toBe(0);
    });

    it("should roll back when a query fails, even when the error is swallowed", async () => {
      const result = await ds.transaction(async (tx) => {
        await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "a" }));
        // unique violation
        const failed = await tx.query(
          tx.queryBuilder("brand").insert({ name: "a" })
        );

        expect(failed.error?.code).toBe("QUERY_FAILED");

        return "ignored";
      });

      expect(result.error).toBeDefined();
      await expect(countBrands()).resolves.toBe(0);
    });

    it("should report the spans of the transaction queries in the meta", async () => {
      const { meta } = await ds.transactionOrThrow(async (tx) => {
        await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "a" }), {
          name: "insert",
        });
      });

      expect(meta.getSpansByType("sql")).toHaveLength(1);
    });

    it("should throw from transactionOrThrow", async () => {
      await expect(
        ds.transactionOrThrow(async () => {
          throw new Error("boom");
        })
      ).rejects.toThrow(/.+/);
    });

    it("should not support nested transactions", async () => {
      const result = await ds.transaction(async (tx) => {
        const nested = tx as unknown as KnexDatasource;
        return await nested.transaction(async () => "nested");
      });

      expect(result.error).toBeUndefined();

      const inner = result.data as { error?: { message: string } };

      expect(inner.error?.message).toContain("Nested transactions");
    });

    it("should abort with the transaction signal", async () => {
      const controller = new AbortController();
      const result = await ds.transaction(
        async (tx) => {
          controller.abort(new Error("stop"));
          const { error } = await tx.query(
            tx.queryBuilder("brand").select("*")
          );
          return error?.code;
        },
        { signal: controller.signal }
      );

      expect(result.error?.code).toBe("ABORTED");
      await expect(countBrands()).resolves.toBe(0);
    });

    it("should report a conflict outside of a transaction as QUERY_CONFLICT", async () => {
      await db("brand").insert({ id: 90, name: "dup" });
      // a duplicate key stands for a deadlock here
      const isTransactionConflict = (error: unknown) =>
        (error as { code?: unknown }).code === "SQLITE_CONSTRAINT_PRIMARYKEY";
      const insert = (target: KnexDatasource) =>
        target.queryBuilder("brand").insert({ id: 90, name: "x" });
      const conflictDs = new KnexDatasource({
        connection: db,
        isTransactionConflict,
      });
      const { error } = await conflictDs.query(insert(conflictDs));

      expect(error?.code).toBe("QUERY_CONFLICT");
      await expect(
        conflictDs.queryOrThrow(insert(conflictDs))
      ).rejects.toBeInstanceOf(QErrors.QueryConflict);

      // the connection of the caller is a transaction: it must run again
      await db.transaction(async (trx) => {
        const inTransaction = new KnexDatasource({
          connection: trx,
          isTransactionConflict,
        });
        const result = await inTransaction.query(insert(inTransaction));

        expect(result.error?.code).toBe("QUERY_FAILED");
      });

      // so is the transaction set on the query itself
      await db.transaction(async (trx) => {
        const result = await conflictDs.query(
          insert(conflictDs).transacting(trx)
        );

        expect(result.error?.code).toBe("QUERY_FAILED");
      });
    });

    describe("retry of a query", () => {
      const retry = { baseDelayMs: 0 };
      // a duplicate key stands for a deadlock here
      const isDuplicate = (error: unknown) =>
        (error as { code?: unknown }).code === "SQLITE_CONSTRAINT_PRIMARYKEY";

      /** The insert conflicts `conflicts` times. */
      const createConflicting = async (
        conflicts: number,
        defaultOptions?: KnexDatasourceDefaultOptions
      ) => {
        await db("brand").insert({ id: 90, name: "dup" });
        const executed: { sql: string; timeout?: number }[] = [];
        db.on("query", (query: { sql: string; timeout?: number }) => {
          if (query.sql.startsWith("insert")) {
            executed.push(query);
          }
        });
        const removeDuplicate = async () => {
          await db("brand").where({ id: 90 }).delete();
        };
        let count = 0;
        const conflictDs = new KnexDatasource({
          connection: db,
          isTransactionConflict: (error) => {
            if (!isDuplicate(error)) {
              return false;
            }
            count++;
            if (count === conflicts) {
              // before the retry: there's a single connection
              void removeDuplicate();
            }
            return true;
          },
          ...(defaultOptions === undefined ? {} : { defaultOptions }),
        });
        const insert = conflictDs
          .queryBuilder("brand")
          .insert({ id: 90, name: "x" });
        return { conflictDs, insert, executed };
      };

      it("should run the query again after a conflict", async () => {
        const { conflictDs, insert, executed } = await createConflicting(2);
        const { error, meta } = await conflictDs.query(insert, { retry });

        expect(error).toBeUndefined();
        expect(executed).toHaveLength(3);
        expect(meta.getSpansByType("sql")).toMatchObject([{ retries: 2 }]);
        await expect(countBrands()).resolves.toBe(1);
      });

      it("should run the same query again when its builder changes meanwhile", async () => {
        const run = async (
          getQuery: (insert: KnexQuery) => KnexQuery,
          change: (query: KnexQuery) => void
        ) => {
          await db("brand").delete();
          const { conflictDs, insert, executed } = await createConflicting(1);
          const query = getQuery(insert);
          const onQuery = vi.fn<() => void>();
          query.on("query", onQuery);
          const { error } = await conflictDs.query(query, {
            retry: {
              ...retry,
              // before the wait
              shouldRetry: () => {
                change(query);
                return true;
              },
            },
          });

          expect(error).toBeUndefined();
          // the listeners of the query are kept
          expect(onQuery).toHaveBeenCalledTimes(2);
          expect(executed).toHaveLength(2);

          const rows: unknown = await db("brand").select("id", "name");
          return rows;
        };
        const builder = await run(
          (insert) => insert,
          (query) => {
            void (query as Knex.QueryBuilder).insert({ id: 91, name: "other" });
          }
        );
        const raw = await run(
          () => db.raw("insert into brand (id, name) values (?, ?)", [90, "x"]),
          (query) => {
            // `set()` of Knex, not in its types
            Object.assign(query, { sql: "delete from brand", bindings: [] });
          }
        );

        expect(builder).toStrictEqual([{ id: 90, name: "x" }]);
        expect(raw).toStrictEqual([{ id: 90, name: "x" }]);
      });

      it("should use defaultOptions.query.retry, the call wins", async () => {
        const { conflictDs, insert, executed } = await createConflicting(
          Infinity,
          { query: { retry: { maxAttempts: 2, ...retry } } }
        );

        await expect(conflictDs.query(insert)).resolves.toMatchObject({
          error: { code: "QUERY_CONFLICT" },
        });
        expect(executed).toHaveLength(2);

        await conflictDs.query(insert, { retry: { maxAttempts: 1 } });

        expect(executed).toHaveLength(3);

        await conflictDs.query(insert, { retry: false });

        expect(executed).toHaveLength(4);

        // the default options of the datasource
        await conflictDs.query(insert, { retry: true });

        expect(executed).toHaveLength(6);
      });

      it("should never retry in a transaction", async () => {
        const shouldRetry = vi.fn<(error: unknown) => boolean>(() => true);
        const options = { retry: { ...retry, shouldRetry } };
        const { conflictDs, insert, executed } =
          await createConflicting(Infinity);
        await conflictDs.transaction((tx) => tx.queryOrThrow(insert, options));
        await db.transaction(async (trx) => {
          await new KnexDatasource({ connection: trx }).query(insert, options);
          // set on the query
          await conflictDs.query(insert.clone().transacting(trx), options);
        });

        expect(executed).toHaveLength(3);
        expect(shouldRetry).not.toHaveBeenCalled();
      });

      it("should give what's left of the timeout to each attempt", async () => {
        // like Postgres and MySQL: Knex cancels the query after its timeout
        Object.assign(db.client as object, { canCancelQuery: true });
        const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
        const { conflictDs, insert, executed } = await createConflicting(1);
        const { error } = await conflictDs.query(insert, {
          timeout: 5000,
          // waits 50ms
          retry: { baseDelayMs: 100 },
        });
        random.mockRestore();
        const [first = 0, second = 0] = executed.map(({ timeout }) => timeout);

        expect(error).toBeUndefined();
        expect(first).toBeGreaterThan(4500);
        // the timers can be 1ms early
        expect(first - second).toBeGreaterThanOrEqual(49);
      });

      it("should cover all the attempts with the timeout", async () => {
        const { conflictDs, insert } = await createConflicting(Infinity);
        const { error } = await conflictDs.query(insert, {
          timeout: 50,
          retry: { maxAttempts: 10_000, baseDelayMs: 5, maxDelayMs: 5 },
        });

        expect(error).toMatchObject({
          code: "ABORTED",
          cause: expect.objectContaining({ name: "TimeoutError" }),
        });
      });

      it("should report an invalid option without running the query", async () => {
        const { conflictDs, insert, executed } = await createConflicting(1);
        const { error } = await conflictDs.query(insert, {
          retry: { baseDelayMs: -1 },
        });

        expect(error).toMatchObject({
          code: "QUERY_FAILED",
          message:
            "retry.baseDelayMs must be a non-negative finite number, got -1",
        });
        expect(executed).toHaveLength(0);
      });
    });

    it("should survive an isTransactionConflict that throws", async () => {
      await db("brand").insert({ id: 90, name: "dup" });
      const isTransactionConflict = vi
        .fn<(error: unknown) => boolean>()
        .mockImplementation(() => {
          throw new Error("bad predicate");
        });
      const badDs = new KnexDatasource({
        connection: db,
        isTransactionConflict,
      });
      const insert = badDs.queryBuilder("brand").insert({ id: 90, name: "x" });

      const failed = await badDs.query(insert.clone());

      expect(failed.error?.code).toBe("QUERY_FAILED");
      expect(isTransactionConflict).toHaveBeenCalledOnce();

      const { error } = await badDs.transaction((tx) =>
        tx.queryOrThrow(tx.queryBuilder("brand").insert({ id: 90, name: "x" }))
      );

      expect(error?.code).toBe("ROLLED_BACK");

      // an aborted query isn't a conflict
      isTransactionConflict.mockClear();
      const aborted = await badDs.query(insert.clone(), {
        signal: AbortSignal.abort(),
      });

      expect(aborted.error?.code).toBe("ABORTED");
      expect(isTransactionConflict).not.toHaveBeenCalled();
    });

    it("should report a driver conflict received after a query-level abort", async () => {
      await db("brand").insert({ id: 90, name: "dup" });
      const conflictDs = new KnexDatasource({
        connection: db,
        // a duplicate key stands for a deadlock here
        isTransactionConflict: (error) =>
          (error as { code?: unknown }).code === "SQLITE_CONSTRAINT_PRIMARYKEY",
      });
      const controller = new AbortController();
      const result = await conflictDs.transaction(async (tx) => {
        // aborted once running, before the driver reports its error
        db.once("query", () => {
          controller.abort(new Error("stop"));
        });
        const { error } = await tx.query(
          tx.queryBuilder("brand").insert({ id: 90, name: "x" }),
          { signal: controller.signal }
        );

        expect(error?.code).toBe("ABORTED");
      });

      expect(result.error?.code).toBe("TRANSACTION_CONFLICT");
    });

    it("should not leak the connection after a failed transaction", async () => {
      for (let i = 0; i < 3; i++) {
        await ds.transaction(async () => {
          throw new Error("boom");
        });
      }

      await expect(countBrands()).resolves.toBe(0);
    });
  });

  describe("savepoint", () => {
    it("should keep the savepoint writes when it resolves", async () => {
      await ds.transactionOrThrow(async (tx) => {
        await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "a" }));
        await tx.savepointOrThrow(async (sp) => {
          await sp.queryOrThrow(sp.queryBuilder("brand").insert({ name: "b" }));
        });
      });

      await expect(countBrands()).resolves.toBe(2);
    });

    it("should roll back to the savepoint and continue the transaction", async () => {
      const { error } = await ds.transaction(async (tx) => {
        await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "a" }));
        const sp = await tx.savepoint(async (inner) => {
          await inner.queryOrThrow(
            inner.queryBuilder("brand").insert({ name: "b" })
          );
          throw new Error("savepoint boom");
        });

        expect(sp.error?.message).toContain("savepoint boom");

        await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "c" }));
      });

      expect(error).toBeUndefined();

      const { data } = await ds.queryOrThrow(
        ds.queryBuilder("brand").select("name").orderBy("name")
      );

      expect(data).toStrictEqual([{ name: "a" }, { name: "c" }]);
    });

    it("should support nested savepoints", async () => {
      await ds.transactionOrThrow(async (tx) => {
        await tx.savepointOrThrow(async (sp1) => {
          await sp1.queryOrThrow(
            sp1.queryBuilder("brand").insert({ name: "a" })
          );
          await sp1.savepoint(async (sp2) => {
            await sp2.queryOrThrow(
              sp2.queryBuilder("brand").insert({ name: "b" })
            );
            sp2.rollback();
          });
        });
      });
      const { data } = await ds.queryOrThrow(
        ds.queryBuilder("brand").select("name")
      );

      expect(data).toStrictEqual([{ name: "a" }]);
    });

    it("should undo a savepoint that isn't awaited, before the commit", async () => {
      const { data, error } = await ds.transaction(async (tx) => {
        const savepoint = tx.savepoint(async (sp) => {
          await sp.queryOrThrow(sp.queryBuilder("brand").insert({ name: "a" }));
          await sleep(20);
          sp.rollback("undo it");
        });
        await sleep(10);
        return { savepoint: () => savepoint };
      });
      const savepoint = await data?.savepoint();

      expect(error).toBeUndefined();
      // the insert didn't fail
      expect(savepoint?.error).toMatchObject({
        code: "ROLLED_BACK",
        message: expect.stringContaining("undo it") as unknown,
      });
      await expect(countBrands()).resolves.toBe(0);
    });

    it("should keep the queries of the transaction run while a savepoint is open", async () => {
      const { error } = await ds.transaction(async (tx) => {
        void tx.savepoint(async (sp) => {
          await sp.queryOrThrow(sp.queryBuilder("brand").insert({ name: "a" }));
          await sleep(20);
          sp.rollback();
        });
        await sleep(5);
        // it waits for the end of the savepoint
        await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "b" }));
      });

      expect(error).toBeUndefined();
      await expect(countBrands()).resolves.toBe(1);
    });

    it("should refuse a query of the transaction in the callback of a savepoint", async () => {
      const { data } = await ds.transaction(async (tx) => {
        await tx.savepoint(async () => {
          await tx.queryOrThrow(tx.queryBuilder("brand").insert({ name: "a" }));
        });
      });

      expect(data).toBeUndefined();
      await expect(countBrands()).resolves.toBe(0);
    });

    it("should run the savepoint queries built with the transaction builder in the savepoint", async () => {
      await ds.transaction(async (tx) => {
        await tx.savepoint(async (sp) => {
          // built with the transaction, run in the savepoint: no deadlock
          await sp.queryOrThrow(tx.queryBuilder("brand").insert({ name: "a" }));
          sp.rollback();
        });
      });

      await expect(countBrands()).resolves.toBe(0);
    });
  });
});

import { QErrors } from "@flowblade/core";
import { SQL } from "bun";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { sql } from "../index.ts";
import {
  BunSqlDatasource,
  type BunSqlTransactionDatasource,
} from "./bun-sql-datasource.ts";

const insert = (id: number) => sql`INSERT INTO product VALUES (${id})`;
const selectIds = sql<{ id: number }>`SELECT id FROM product ORDER BY id`;

describe("BunSqlDatasource transactions on SQLite in memory", () => {
  let connection: SQL;
  let ds: BunSqlDatasource;

  const getIds = async (): Promise<number[]> => {
    const { data } = await ds.queryOrThrow(selectIds);
    return data.map(({ id }) => id);
  };

  beforeEach(async () => {
    connection = new SQL("sqlite://:memory:");
    ds = new BunSqlDatasource({ connection });
    await connection.unsafe("CREATE TABLE product (id INTEGER PRIMARY KEY)");
  });

  afterEach(async () => {
    await connection.close();
  });

  it("should commit", async () => {
    const { data, error, meta } = await ds.transaction(async (tx) => {
      await tx.queryOrThrow(insert(1));
      await tx.queryOrThrow(insert(2));
      return "done";
    });

    expect(error).toBeUndefined();
    expect(data).toBe("done");
    expect(meta.getSpansByType("sql")).toHaveLength(2);
    await expect(getIds()).resolves.toStrictEqual([1, 2]);
  });

  it("should roll back when the callback throws", async () => {
    const cause = new Error("no stock");
    const { error } = await ds.transaction(async (tx) => {
      await tx.queryOrThrow(insert(1));
      throw cause;
    });

    expect(error).toMatchObject({ code: "ROLLED_BACK", cause });
    await expect(getIds()).resolves.toStrictEqual([]);
  });

  it("should roll back with rollback(), and throw with transactionOrThrow()", async () => {
    await expect(
      ds.transactionOrThrow(async (tx) => {
        await tx.queryOrThrow(insert(1));
        tx.rollback("not needed");
      })
    ).rejects.toThrow(QErrors.RolledBack);
    await expect(getIds()).resolves.toStrictEqual([]);
  });

  it("should roll back after a failed query, unless told otherwise", async () => {
    const insertTwice = async (tx: BunSqlTransactionDatasource) => {
      await tx.queryOrThrow(insert(1));
      const { error } = await tx.query(insert(1));
      return error?.code;
    };
    const failed = await ds.transaction(insertTwice);

    expect(failed.error?.code).toBe("TRANSACTION_FAILED");
    await expect(getIds()).resolves.toStrictEqual([]);

    const committed = await ds.transaction(insertTwice, {
      onFailedQuery: "commit",
    });

    expect(committed.data).toBe("QUERY_FAILED");
    await expect(getIds()).resolves.toStrictEqual([1]);
  });

  it("should roll back when the commit fails, and release the connection", async () => {
    await connection.unsafe("PRAGMA foreign_keys = ON");
    await connection.unsafe(
      "CREATE TABLE price (product_id INT REFERENCES product (id) DEFERRABLE INITIALLY DEFERRED)"
    );
    const { error } = await ds.transaction(async (tx) => {
      await tx.queryOrThrow(sql`INSERT INTO price VALUES (${9})`);
    });

    expect(error?.code).toBe("TRANSACTION_FAILED");
    expect(error?.cause).toBeInstanceOf(SQL.SQLiteError);
    await expect(
      ds.queryOrThrow(sql`SELECT * FROM price`)
    ).resolves.toMatchObject({ data: [] });
  });

  it("should wait for a query that isn't awaited", async () => {
    const { error } = await ds.transaction(async (tx) => {
      void tx.query(insert(1));
    });

    expect(error).toBeUndefined();
    await expect(getIds()).resolves.toStrictEqual([1]);
  });

  it("should refuse a query after the end of the transaction", async () => {
    const { data: tx } = await ds.transactionOrThrow(async (tx_) => tx_);
    const { error } = await tx.query(insert(1));

    expect(error?.code).toBe("QUERY_FAILED");
    await expect(getIds()).resolves.toStrictEqual([]);
  });

  it("should tell what a transaction supports", async () => {
    await ds.transactionOrThrow(async (tx) => {
      expect(tx.features).toMatchObject({
        transactions: false,
        savepoints: true,
        queryRetry: false,
      });
      expect(tx.getConnection()).toBe(connection);
    });
  });

  it("should refuse an isolation level", async () => {
    const { error } = await ds.transaction(async () => "done", {
      isolationLevel: "serializable",
    });

    expect(error?.code).toBe("TRANSACTION_FAILED");
    expect(error?.message).toContain("isn't supported by SQLite");
  });

  it("should ignore the access mode", async () => {
    await ds.transactionOrThrow(
      async (tx) => await tx.queryOrThrow(insert(1)),
      {
        accessMode: "read only",
      }
    );

    await expect(getIds()).resolves.toStrictEqual([1]);
  });

  describe("on the only connection", () => {
    it("should run the other queries after the transaction, also of another datasource", async () => {
      const other = new BunSqlDatasource({ connection });
      const inTransaction = Promise.withResolvers<undefined>();
      const transaction = ds.transaction(async (tx) => {
        await tx.queryOrThrow(insert(1));
        inTransaction.resolve(undefined);
        await Bun.sleep(20);
        throw new Error("rolled back");
      });
      await inTransaction.promise;
      const results = await Promise.all([
        ds.query(insert(2)),
        other.query(insert(3)),
      ]);
      await transaction;

      expect(results.map(({ error }) => error)).toStrictEqual([
        undefined,
        undefined,
      ]);
      expect(
        results[0].meta.getSpansByType("sql")[0]?.acquireTimeMs
      ).toBeGreaterThanOrEqual(15);
      // the rollback didn't undo them
      await expect(getIds()).resolves.toStrictEqual([2, 3]);
    });

    it("should run the transactions one after the other", async () => {
      const results = await Promise.all(
        [1, 2, 3].map(
          async (id) =>
            await ds.transaction(async (tx) => {
              await tx.queryOrThrow(insert(id));
              await Bun.sleep(1);
              const { data } = await tx.queryOrThrow(selectIds);
              return data.length;
            })
        )
      );

      expect(results.map(({ data }) => data)).toStrictEqual([1, 2, 3]);
    });

    it("should stop waiting after a timeout", async () => {
      const end = Promise.withResolvers<undefined>();
      const transaction = ds.transaction(async () => {
        await end.promise;
      });
      const [query, second] = await Promise.all([
        ds.query(insert(1), { timeout: 10 }),
        ds.transaction(async () => "done", { signal: AbortSignal.timeout(10) }),
      ]);
      end.resolve(undefined);
      await transaction;

      for (const { error } of [query, second]) {
        expect(error).toMatchObject({
          code: "ABORTED",
          cause: { name: "TimeoutError" },
        });
      }

      await expect(getIds()).resolves.toStrictEqual([]);
    });

    it("should refuse to wait in the callback of the transaction", async () => {
      const { data, error } = await ds.transaction(async () => {
        const query = await ds.query(insert(1));
        const nested = await ds.transaction(async () => "done");
        return [query.error?.message, nested.error?.message];
      });

      expect(error).toBeUndefined();
      expect(data).toHaveLength(2);

      for (const message of data ?? []) {
        expect(message).toContain("the only connection of SQLite");
      }
    });

    it("should refuse to wait in the transaction of another database too", async () => {
      await using otherConnection = new SQL("sqlite://:memory:");
      const other = new BunSqlDatasource({ connection: otherConnection });
      const { data: message } = await ds.transactionOrThrow(async () => {
        const { data } = await other.transactionOrThrow(async () => {
          const { error } = await ds.query(insert(1));
          return error?.message;
        });
        return data;
      });

      expect(message).toContain("the only connection of SQLite");
    });

    it("should run what the callback started, once the transaction has ended", async () => {
      const { data } = await ds.transactionOrThrow(async () => {
        return {
          later: (async () => {
            await Bun.sleep(10);
            return await ds.query(insert(1));
          })(),
        };
      });
      const { error } = await data.later;

      expect(error).toBeUndefined();
      await expect(getIds()).resolves.toStrictEqual([1]);
    });

    it("should not wait for another database", async () => {
      await using otherConnection = new SQL("sqlite://:memory:");
      const other = new BunSqlDatasource({ connection: otherConnection });
      const { data } = await ds.transactionOrThrow(
        async () =>
          await other.queryOrThrow(sql<{ one: number }>`SELECT 1 AS one`)
      );

      expect(data.data).toStrictEqual([{ one: 1 }]);
    });

    it("should be given back when an aborted transaction never ends", async () => {
      const { error } = await ds.transaction(
        async (tx) => {
          await tx.queryOrThrow(insert(1));
          await Promise.withResolvers<never>().promise;
        },
        { signal: AbortSignal.timeout(10) }
      );

      expect(error?.code).toBe("ABORTED");
      await expect(getIds()).resolves.toStrictEqual([]);
    });
  });

  describe("savepoint", () => {
    it("should only undo the savepoint", async () => {
      const { error } = await ds.transaction(async (tx) => {
        await tx.queryOrThrow(insert(1));
        const failed = await tx.savepoint(async (sp) => {
          await sp.queryOrThrow(insert(2));
          await sp.queryOrThrow(insert(1));
        });

        expect(failed.error?.code).toBe("ROLLED_BACK");

        await tx.savepointOrThrow(async (sp) => {
          await sp.queryOrThrow(insert(3));
          // nested
          await sp.savepoint(async (nested) => {
            await nested.queryOrThrow(insert(4));
            nested.rollback();
          });
        });
      });

      expect(error).toBeUndefined();
      await expect(getIds()).resolves.toStrictEqual([1, 3]);
    });

    it("should keep a savepoint started during another one that is undone", async () => {
      const { data } = await ds.transactionOrThrow(
        async (tx) =>
          await Promise.all([
            tx.savepoint(async (sp) => {
              await sp.queryOrThrow(insert(1));
              await Bun.sleep(10);
              sp.rollback();
            }),
            tx.savepoint(async (sp) => {
              await sp.queryOrThrow(insert(2));
            }),
          ])
      );

      expect(data.map(({ error }) => error?.code)).toStrictEqual([
        "ROLLED_BACK",
        undefined,
      ]);
      await expect(getIds()).resolves.toStrictEqual([2]);
    });

    it("should keep a query of the transaction sent during a savepoint that is undone", async () => {
      const { data } = await ds.transactionOrThrow(async (tx) => {
        const savepoint = tx.savepoint(async (sp) => {
          await sp.queryOrThrow(insert(1));
          await Bun.sleep(10);
          sp.rollback();
        });
        await Bun.sleep(1);
        const [first, second] = await Promise.all([
          tx.query(insert(2)),
          tx.savepoint(async (sp) => await sp.queryOrThrow(insert(3))),
          savepoint,
        ]);
        return [first.error, second.error];
      });

      expect(data).toStrictEqual([undefined, undefined]);
      await expect(getIds()).resolves.toStrictEqual([2, 3]);
    });

    it("should refuse a query of the transaction in the callback of the savepoint", async () => {
      const { error } = await ds.transaction(async (tx) => {
        await tx.savepointOrThrow(async () => {
          // instead of the datasource of the callback
          await tx.queryOrThrow(insert(1));
        });
      });

      expect(error?.message).toContain("with the datasource of this callback");
      await expect(getIds()).resolves.toStrictEqual([]);
    });

    it("should stop waiting for a savepoint when the query times out", async () => {
      const { data } = await ds.transactionOrThrow(
        async (tx) => {
          const savepoint = tx.savepoint(async (sp) => {
            await Bun.sleep(30);
            await sp.queryOrThrow(insert(1));
          });
          const { error } = await tx.query(insert(2), { timeout: 5 });
          await savepoint;
          return error?.code;
        },
        { onFailedQuery: "commit" }
      );

      expect(data).toBe("ABORTED");
      await expect(getIds()).resolves.toStrictEqual([1]);
    });

    it("should refuse to wait in the callback of the savepoint", async () => {
      const { error } = await ds.transaction(async (tx) => {
        await tx.savepointOrThrow(async () => {
          // instead of the datasource of the callback
          await tx.savepointOrThrow(async () => "done");
        });
      });

      expect(error?.message).toContain("with the datasource of this callback");
    });

    it("should run the savepoints that aren't awaited, before the commit", async () => {
      const { error } = await ds.transaction(async (tx) => {
        void tx.savepoint(async (sp) => {
          await sp.queryOrThrow(insert(1));
          await Bun.sleep(20);
          sp.rollback();
        });
        // it waits for the end of the first one
        void tx.savepoint(async (sp) => {
          await sp.queryOrThrow(insert(2));
        });
        await Bun.sleep(10);
      });

      expect(error).toBeUndefined();
      await expect(getIds()).resolves.toStrictEqual([2]);
    });

    it("should not start a savepoint that waited until the end of the transaction", async () => {
      let waiting:
        | Promise<{ error?: { message: string } | undefined }>
        | undefined;
      const { error } = await ds.transaction(async (tx) => {
        const first = tx.savepoint(async () => {
          await Bun.sleep(10);
        });
        waiting = tx.savepoint(async (sp) => {
          await sp.queryOrThrow(insert(1));
        });
        await Promise.race([first, Bun.sleep(1)]);
        throw new Error("stop");
      });
      const result = await waiting;

      expect(error?.code).toBe("ROLLED_BACK");
      expect(result?.error).toBeDefined();
      await expect(getIds()).resolves.toStrictEqual([]);
      // no transaction was left open
      await expect(
        ds.transactionOrThrow(async () => "done")
      ).resolves.toMatchObject({ data: "done" });
    });

    it("should throw with savepointOrThrow()", async () => {
      const cause = new Error("stop");
      const { error } = await ds.transaction(async (tx) => {
        await tx.queryOrThrow(insert(1));
        await tx.savepointOrThrow(async () => {
          throw cause;
        });
      });

      expect(error).toMatchObject({ code: "ROLLED_BACK", cause });
      await expect(getIds()).resolves.toStrictEqual([]);
    });
  });

  describe("transaction ended by SQLite", () => {
    const insertOrRollback = (id: number) =>
      sql`INSERT OR ROLLBACK INTO product VALUES (${id})`;

    it.each(["rollback", "commit"] as const)(
      "should not write the next queries, with onFailedQuery: %s",
      async (onFailedQuery) => {
        const codes: (string | undefined)[] = [];
        const { error } = await ds.transaction(
          async (tx) => {
            const results = await Promise.all([
              tx.query(insert(1)),
              tx.query(insertOrRollback(1)),
              tx.query(insert(2)),
            ]);
            results.push(await tx.query(insert(3)));
            codes.push(...results.map((result) => result.error?.code));
          },
          { onFailedQuery }
        );

        expect(codes).toStrictEqual([
          undefined,
          "QUERY_FAILED",
          "QUERY_FAILED",
          "QUERY_FAILED",
        ]);
        expect(error?.code).toBe("TRANSACTION_FAILED");
        expect(error?.message).not.toContain("Rollback failed");
        await expect(getIds()).resolves.toStrictEqual([]);
      }
    );

    it("should not write after a savepoint that ended it", async () => {
      const { error } = await ds.transaction(async (tx) => {
        await tx.queryOrThrow(insert(1));
        await tx.savepoint(async (sp) => await sp.query(insertOrRollback(1)));
        await tx.query(insert(2));
      });

      expect(error?.code).toBe("TRANSACTION_FAILED");
      expect(error?.message).toContain("rolled back the whole transaction");
      await expect(getIds()).resolves.toStrictEqual([]);

      // the connection still works
      await ds.transactionOrThrow(async (tx) => await tx.query(insert(4)));

      await expect(getIds()).resolves.toStrictEqual([4]);
    });

    it("should continue after another failure", async () => {
      await ds.transactionOrThrow(
        async (tx) => {
          await tx.queryOrThrow(insert(1));
          await tx.query(insert(1));
          await tx.queryOrThrow(insert(2));
        },
        { onFailedQuery: "commit" }
      );

      await expect(getIds()).resolves.toStrictEqual([1, 2]);
    });
  });
});

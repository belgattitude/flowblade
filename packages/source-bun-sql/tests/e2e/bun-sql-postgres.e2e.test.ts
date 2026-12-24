import { QErrors } from "@flowblade/core";
import { SQL } from "bun";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
} from "vitest";

import {
  BunSqlDatasource,
  type BunSqlTransactionDatasource,
  sql,
} from "../../src/index.ts";

type Stock = { id: number; name: string; quantity: number };

const selectStock = sql<Stock>`SELECT id, name, quantity FROM stock ORDER BY id`;
const insert = (id: number) =>
  sql`INSERT INTO stock (id, name, quantity) VALUES (${id}, ${`n${id}`}, ${1})`;
const sleep = (seconds: number) => sql`SELECT pg_sleep(${seconds})`;

const timeoutError = { code: "ABORTED", cause: { name: "TimeoutError" } };

const elapsed = async (fn: () => Promise<unknown>): Promise<number> => {
  const start = performance.now();
  await fn();
  return performance.now() - start;
};

describe("BunSqlDatasource on Postgres", () => {
  let connection: SQL;
  let ds: BunSqlDatasource;
  /** With a single connection: a test hangs when it isn't given back */
  let single: BunSqlDatasource;

  const getIds = async (from = ds): Promise<number[]> => {
    const { data } = await from.queryOrThrow(selectStock);
    return data.map(({ id }) => id);
  };

  /** The queries still running on the server */
  const getRunning = async (): Promise<string[]> => {
    const { data } = await ds.queryOrThrow(
      sql<{ query: string }>`
        SELECT query FROM pg_stat_activity
        WHERE state = 'active' AND pid <> pg_backend_pid() AND query LIKE '%pg_sleep%'`
    );
    return data.map(({ query }) => query);
  };

  /** Run while the only connection of `single` is in use. */
  const whileBusy = async <T>(fn: () => Promise<T>): Promise<T> => {
    const started = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const holding = single.transaction(async () => {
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

  beforeAll(async () => {
    const url = inject("postgresUrl");
    connection = new SQL(url, { max: 5 });
    ds = new BunSqlDatasource({ connection });
    single = new BunSqlDatasource({ connection: new SQL(url, { max: 1 }) });
    await ds.queryOrThrow(
      sql`CREATE TABLE stock (id INT PRIMARY KEY, name TEXT NOT NULL, quantity INT NOT NULL)`
    );
  });

  beforeEach(async () => {
    await ds.queryOrThrow(sql`TRUNCATE stock`);
    await ds.queryOrThrow(
      sql`INSERT INTO stock VALUES (1, 'a', 10), (2, 'b', 10), (3, 'c', 10)`
    );
  });

  afterAll(async () => {
    await connection.close();
    await single.getConnection().close();
  });

  describe("query", () => {
    it("should return the rows", async () => {
      const { data, error, meta } = await ds.query(selectStock);

      expect(error).toBeUndefined();
      expect(data).toStrictEqual([
        { id: 1, name: "a", quantity: 10 },
        { id: 2, name: "b", quantity: 10 },
        { id: 3, name: "c", quantity: 10 },
      ]);
      expect(meta.getSpansByType("sql")).toMatchObject([{ affectedRows: 0 }]);
    });

    it("should send the values as parameters", async () => {
      const at = new Date("2026-01-02T03:04:05.678Z");
      const { data } = await ds.queryOneOrThrow(
        sql`SELECT ${"it's"}::text AS t, ${at}::timestamptz AS at, ${{ a: [1] }}::jsonb AS j, ${null}::int AS n`
      );
      const { data: rows } = await ds.queryOrThrow(
        sql<{
          id: number;
        }>`SELECT id FROM stock WHERE id IN (${sql.join([1, 3])}) ORDER BY id`
      );

      expect(data).toStrictEqual({ t: "it's", at, j: { a: [1] }, n: null });
      expect(rows).toStrictEqual([{ id: 1 }, { id: 3 }]);
    });

    it("should tell the affected rows of a write", async () => {
      const update = await ds.query(
        sql`UPDATE stock SET quantity = 0 WHERE id > ${1}`
      );
      const returning = await ds.query(
        sql<{ id: number }>`DELETE FROM stock WHERE id = ${1} RETURNING id`
      );

      expect(update.data).toStrictEqual([]);
      expect(update.meta.columnModel).toBeUndefined();
      expect(update.meta.getSpansByType("sql")).toMatchObject([
        { affectedRows: 2 },
      ]);
      expect(returning.data).toStrictEqual([{ id: 1 }]);
      expect(returning.meta.getSpansByType("sql")).toMatchObject([
        { affectedRows: 1 },
      ]);
    });

    it("should return plain arrays, with or without values", async () => {
      // Bun has typed arrays for these INTEGER[] and REAL[], only with values
      const columns = sql`'{1,2}'::int[] AS i, '{}'::int[] AS empty, '{1,NULL}'::int[] AS n,
        '{0.5}'::real[] AS r, '{{1},{2}}'::int[] AS nested, 'a'::bytea AS bytes`;
      const results = await Promise.all([
        ds.queryOneOrThrow(sql`SELECT ${columns}`),
        ds.queryOneOrThrow(sql`SELECT ${columns} WHERE 1 = ${1}`),
      ]);

      for (const { data } of results) {
        expect(data).toStrictEqual({
          i: [1, 2],
          empty: [],
          n: [1, null],
          r: [0.5],
          nested: [[1], [2]],
          bytes: Buffer.from("a"),
        });
      }
    });

    it("should return the error of the database", async () => {
      const { data, error } = await ds.query(insert(1));

      expect(data).toBeUndefined();
      expect(error?.code).toBe("QUERY_FAILED");
      expect(error?.cause).toBeInstanceOf(SQL.PostgresError);
      expect(error?.cause).toMatchObject({ errno: "23505" });
      await expect(ds.queryOrThrow(insert(1))).rejects.toThrow(
        QErrors.QueryFailed
      );
    });

    it("should not give a value in the message with logParams: false", async () => {
      const safe = new BunSqlDatasource({ connection, logParams: false });
      const { error } = await safe.query(sql`SELECT ${"secret"}::text::int`);

      expect(error?.message).toBe("Query failed (code 22P02)");
    });

    it("should return the rows of the last statement", async () => {
      const { data, meta } = await ds.query(
        sql`SELECT 1 AS a; SELECT 2 AS b, 3 AS c`
      );

      expect(data).toStrictEqual([{ b: 2, c: 3 }]);
      expect(meta.columnModel?.ids()).toStrictEqual(["b", "c"]);
    });

    it("should return an error without server", async () => {
      await using unreachable = new SQL("postgres://a:b@127.0.0.1:1/test");
      const other = new BunSqlDatasource({ connection: unreachable });
      const results = await Promise.all([
        other.query(selectStock),
        other.query(selectStock, { timeout: 5000 }),
        other.transaction(async () => "done"),
      ]);

      expect(results.map(({ error }) => error?.code)).toStrictEqual([
        "QUERY_FAILED",
        "QUERY_FAILED",
        "TRANSACTION_FAILED",
      ]);
    });
  });

  describe("column model", () => {
    const columns = `1::int2 AS i2, 1::int4 AS i4, 1::int8 AS i8, 1.5::float8 AS f8,
      '1.50'::numeric(10,2) AS n, '{1.5}'::numeric[] AS na, '{1}'::int8[] AS i8a,
      '{1}'::int4[] AS i4a, '{0.5}'::float4[] AS f4a, 'x'::text AS t, 'x'::varchar(5) AS v, true AS b,
      '2026-01-02'::date AS d, now() AS tz, now()::timestamp AS ts, '10:00'::time AS tm,
      '1 day'::interval AS iv, '{1 day}'::interval[] AS iva, '{"a":1}'::jsonb AS j, 'a'::bytea AS by,
      gen_random_uuid() AS u, '{2026-01-02}'::date[] AS da, '10.0.0.1'::inet AS ip`;

    const arraysAndObjects = new Set([
      "na",
      "i8a",
      "i4a",
      "f4a",
      "iva",
      "da",
      "by",
      "j",
    ]);

    const getJsType = (value: unknown): string =>
      value instanceof Date ? "date" : typeof value;

    it.for([
      { bigint: false, values: [] },
      { bigint: true, values: [] },
      // Bun reads the results in binary
      { bigint: false, values: [1] },
      { bigint: true, values: [1] },
    ])(
      "should tell how the values are delivered, with bigint: $bigint, values: $values",
      async ({ bigint, values }) => {
        const where = values.length > 0 ? "WHERE 1 = $1" : "";
        await using other = new SQL(inject("postgresUrl"), { bigint, max: 1 });
        const typed = new BunSqlDatasource({ connection: other });
        const query = (text: string) =>
          typed.queryOrThrow({
            ...sql``,
            compile: () => {
              return { sql: `${text} ${where}`, values };
            },
          } as unknown as typeof selectStock);
        const { data, meta } = await query(`SELECT ${columns}`);
        const { data: none, meta: emptyMeta } = await query(
          `SELECT * FROM (SELECT ${columns} LIMIT 0) t`
        );
        const { data: nulls, meta: nullsMeta } = await query(
          `SELECT t.* FROM (SELECT ${columns}) t RIGHT JOIN (SELECT 1) o ON false`
        );
        const [row = {}] = data as unknown as Record<string, unknown>[];
        const model = meta.columnModel;

        expect(model?.ids()).toStrictEqual(Object.keys(row));

        for (const [id, value] of Object.entries(row)) {
          // an array, bytes or a json: the value isn't enough to tell it
          const jsType = arraysAndObjects.has(id)
            ? model?.getJsType(id)
            : getJsType(value);

          expect([id, model?.getJsType(id)]).toStrictEqual([id, jsType]);
        }

        expect(row.i8).toBeTypeOf(bigint ? "bigint" : "string");
        // the same one without rows
        expect(none).toStrictEqual([]);
        expect(JSON.stringify(emptyMeta.columnModel)).toBe(
          JSON.stringify(model)
        );
        // or with null values only
        expect(new Set(Object.values(nulls[0] ?? {}))).toStrictEqual(
          new Set([null])
        );
        expect(JSON.stringify(nullsMeta.columnModel)).toBe(
          JSON.stringify(model)
        );
      }
    );

    it("should use the names given by the transform of Bun", async () => {
      await using other = new SQL(inject("postgresUrl"), {
        transform: SQL.camel,
        max: 1,
      });
      const camel = new BunSqlDatasource({ connection: other });
      const { data, meta } = await camel.queryOrThrow(
        sql`SELECT 1 AS product_id`
      );
      const { meta: emptyMeta } = await camel.queryOrThrow(
        sql`SELECT 1 AS product_id LIMIT 0`
      );

      expect(data).toStrictEqual([{ productId: 1 }]);
      expect(meta.columnModel?.ids()).toStrictEqual(["productId"]);
      expect(emptyMeta.columnModel?.ids()).toStrictEqual(["productId"]);
    });

    it("should be optional", async () => {
      const { meta } = await ds.query(selectStock, { includeColumns: false });

      expect(meta.columnModel).toBeUndefined();
    });
  });

  describe("signal and timeout", () => {
    it("should stop the query on the server", async () => {
      const controller = new AbortController();
      const reason = new Error("stop");
      const running = single.query(sleep(10), { signal: controller.signal });

      await expect.poll(getRunning, { timeout: 5000 }).toHaveLength(1);

      controller.abort(reason);
      const { error } = await running;

      expect(error).toMatchObject({ code: "ABORTED", cause: reason });
      await expect(getRunning()).resolves.toStrictEqual([]);
      // the connection is given back
      await expect(getIds(single)).resolves.toStrictEqual([1, 2, 3]);
    });

    it("should stop it after the timeout, also the default one", async () => {
      const withDefault = new BunSqlDatasource({
        connection: single.getConnection(),
        defaultOptions: { query: { timeout: 100 } },
      });
      const ms = await elapsed(async () => {
        const first = await single.query(sleep(10), { timeout: 100 });
        const second = await withDefault.query(sleep(10));

        expect(first.error).toMatchObject(timeoutError);
        expect(second.error).toMatchObject(timeoutError);
      });

      expect(ms).toBeLessThan(5000);
      await expect(getRunning()).resolves.toStrictEqual([]);
    });

    it("should not run a query that timed out while it waited for a connection", async () => {
      const { error, meta } = await whileBusy(
        async () => await single.query(insert(9), { timeout: 100 })
      );
      const [span] = meta.getSpansByType("sql");

      expect(error).toMatchObject(timeoutError);
      expect(span?.acquireTimeMs).toBeGreaterThanOrEqual(90);
      await expect(getIds(single)).resolves.toStrictEqual([1, 2, 3]);
    });

    it("should tell the wait for a connection", async () => {
      let waiting: ReturnType<typeof single.query> | undefined;
      await whileBusy(async () => {
        waiting = single.query(selectStock, { timeout: 5000 });
        await Bun.sleep(200);
      });
      const result = await waiting;
      const [span] = result?.meta.getSpansByType("sql") ?? [];

      expect(result?.error).toBeUndefined();
      expect(span?.acquireTimeMs).toBeGreaterThanOrEqual(190);
      expect(span?.timeMs).toBeLessThan(190);
    });

    it("should not stop the other queries", async () => {
      const results = await Promise.all(
        Array.from({ length: 40 }, (_, i) =>
          ds.query(
            sql<{ i: number }>`SELECT ${i}::int AS i, pg_sleep(0.05)`,
            i % 2 === 0 ? { signal: AbortSignal.timeout(20) } : {}
          )
        )
      );

      const stopped = results.filter((_result, i) => i % 2 === 0);
      const others = results.filter((_result, i) => i % 2 === 1);
      for (const { error } of stopped) {
        expect(error).toMatchObject(timeoutError);
      }

      expect(others.map(({ data }) => data?.[0]?.i)).toStrictEqual(
        Array.from({ length: 20 }, (_, i) => i * 2 + 1)
      );
    });
  });

  describe("transaction", () => {
    it("should commit, or roll back", async () => {
      const committed = await single.transaction(async (tx) => {
        await tx.queryOrThrow(insert(4));
        return "done";
      });
      const rolledBack = await single.transaction(async (tx) => {
        await tx.queryOrThrow(insert(5));
        tx.rollback("not needed");
      });

      expect(committed.data).toBe("done");
      expect(rolledBack.error?.code).toBe("ROLLED_BACK");
      await expect(getIds(single)).resolves.toStrictEqual([1, 2, 3, 4]);
    });

    it.for([
      ["read committed", "read only", "on"],
      ["repeatable read", "read write", "off"],
      ["serializable", undefined, "off"],
    ] as const)(
      "should be %s, %s",
      async ([isolationLevel, accessMode, readOnly]) => {
        const { data } = await single.transactionOrThrow(
          async (tx) => {
            const { data: row } = await tx.queryOneOrThrow(
              sql`SELECT current_setting('transaction_isolation') AS level, current_setting('transaction_read_only') AS read_only`
            );
            return row;
          },
          { isolationLevel, accessMode }
        );

        expect(data).toStrictEqual({
          level: isolationLevel,
          read_only: readOnly,
        });
      }
    );

    it("should refuse the isolation levels that Postgres doesn't have", async () => {
      const results = await Promise.all(
        ["snapshot", "serializable; DROP TABLE stock"].map((isolationLevel) =>
          ds.transaction(async () => "done", {
            isolationLevel: isolationLevel as "snapshot",
          })
        )
      );

      for (const { error } of results) {
        expect(error?.message).toContain("isn't supported by Postgres");
      }

      await expect(getIds()).resolves.toHaveLength(3);
    });

    it("should never commit after a failed query", async () => {
      const fn = async (tx: BunSqlTransactionDatasource) => {
        await tx.queryOrThrow(insert(4));
        await tx.query(insert(1));
      };
      const failed = await single.transaction(fn);
      // Postgres answers ROLLBACK to the COMMIT
      const forced = await single.transaction(fn, { onFailedQuery: "commit" });

      expect(failed.error?.code).toBe("TRANSACTION_FAILED");
      expect(forced.error?.code).toBe("TRANSACTION_FAILED");
      expect(forced.error?.message).toContain("instead of committing it");
      await expect(getIds(single)).resolves.toStrictEqual([1, 2, 3]);
    });

    it("should return the error of the commit", async () => {
      await ds.queryOrThrow(
        sql`CREATE TABLE late (id INT UNIQUE DEFERRABLE INITIALLY DEFERRED)`
      );
      const { error } = await single.transaction(async (tx) => {
        await tx.queryOrThrow(sql`INSERT INTO late VALUES (1), (1)`);
      });

      expect(error).toMatchObject({
        code: "TRANSACTION_FAILED",
        cause: { errno: "23505" },
      });
      await expect(getIds(single)).resolves.toHaveLength(3);
    });

    it("should only undo a savepoint", async () => {
      await single.transactionOrThrow(async (tx) => {
        await tx.queryOrThrow(insert(4));
        const { error } = await tx.savepoint(async (sp) => {
          await sp.queryOrThrow(insert(5));
          await sp.queryOrThrow(insert(1));
        });

        expect(error?.code).toBe("ROLLED_BACK");

        // stopped by its timeout: the transaction goes on too
        const slow = await tx.savepoint(async (sp) => {
          await sp.queryOrThrow(sleep(10), { timeout: 50 });
        });

        expect(slow.error?.cause).toBeInstanceOf(QErrors.Aborted);

        await tx.queryOrThrow(insert(6));
      });

      await expect(getIds(single)).resolves.toStrictEqual([1, 2, 3, 4, 6]);
    });

    it("should keep a query of the transaction sent during a savepoint that is undone", async () => {
      const { data } = await single.transactionOrThrow(async (tx) => {
        const savepoint = tx.savepoint(async (sp) => {
          await sp.queryOrThrow(insert(4));
          await Bun.sleep(50);
          sp.rollback();
        });
        await Bun.sleep(10);
        // sent together, and after the end of the savepoint
        const results = await Promise.all([
          tx.query(insert(5)),
          tx.query(insert(6)),
          tx.savepoint(async (sp) => await sp.queryOrThrow(insert(7))),
          savepoint,
        ]);
        return results.map(({ error }) => error?.code);
      });

      expect(data).toStrictEqual([
        undefined,
        undefined,
        undefined,
        "ROLLED_BACK",
      ]);
      await expect(getIds(single)).resolves.toStrictEqual([1, 2, 3, 5, 6, 7]);
    });

    it("should undo a savepoint that isn't awaited, before the commit", async () => {
      const { data, error } = await single.transaction(async (tx) => {
        const savepoint = tx.savepoint(async (sp) => {
          await sp.queryOrThrow(insert(4));
          await Bun.sleep(20);
          sp.rollback("undo it");
        });
        await Bun.sleep(10);
        return { savepoint: () => savepoint };
      });
      const savepoint = await data?.savepoint();

      expect(error).toBeUndefined();
      // the insert didn't fail
      expect(savepoint?.error).toMatchObject({
        code: "ROLLED_BACK",
        message: expect.stringContaining("undo it") as unknown,
      });
      await expect(getIds(single)).resolves.toStrictEqual([1, 2, 3]);
    });

    it("should keep the queries of the transaction run while a savepoint is open", async () => {
      const { error } = await single.transaction(async (tx) => {
        void tx.savepoint(async (sp) => {
          await sp.queryOrThrow(insert(4));
          await Bun.sleep(20);
          sp.rollback();
        });
        await Bun.sleep(5);
        // it waits for the end of the savepoint
        await tx.queryOrThrow(insert(5));
      });

      expect(error).toBeUndefined();
      await expect(getIds(single)).resolves.toStrictEqual([1, 2, 3, 5]);
    });

    it("should refuse a query of the transaction in the callback of a savepoint", async () => {
      const { data } = await single.transaction(async (tx) => {
        await tx.savepoint(async () => {
          await tx.queryOrThrow(insert(4));
        });
      });

      expect(data).toBeUndefined();
      await expect(getIds(single)).resolves.toStrictEqual([1, 2, 3]);
    });

    it("should stop its query and roll back when it is aborted", async () => {
      const ms = await elapsed(async () => {
        const { error } = await single.transaction(
          async (tx) => {
            await tx.queryOrThrow(insert(4));
            await tx.queryOrThrow(sleep(10));
          },
          { signal: AbortSignal.timeout(100) }
        );

        expect(error).toMatchObject(timeoutError);
      });

      expect(ms).toBeLessThan(5000);
      await expect(getRunning()).resolves.toStrictEqual([]);
      await expect(getIds(single)).resolves.toStrictEqual([1, 2, 3]);
    });

    it("should stop one of its concurrent queries", async () => {
      const { data, error } = await single.transaction(
        async (tx) =>
          await Promise.all([
            tx.query(sleep(10), { timeout: 100 }),
            tx.query(selectStock),
          ])
      );

      expect(data).toBeUndefined();
      expect(error?.code).toBe("TRANSACTION_FAILED");
      await expect(getRunning()).resolves.toStrictEqual([]);
      await expect(getIds(single)).resolves.toHaveLength(3);
    });

    it("should give the connection back when it is lost, or when the callback never ends", async () => {
      const lost = await single.transaction(async (tx) => {
        const { data } = await tx.queryOneOrThrow(
          sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`
        );
        await ds.queryOrThrow(sql`SELECT pg_terminate_backend(${data.pid})`);
        await tx.queryOrThrow(insert(4));
      });
      const stuck = await single.transaction(
        async (tx) => {
          await tx.queryOrThrow(insert(5));
          await Promise.withResolvers<never>().promise;
        },
        { signal: AbortSignal.timeout(50) }
      );

      expect(lost.error).toBeDefined();
      expect(stuck.error).toMatchObject(timeoutError);
      await expect(getIds(single)).resolves.toStrictEqual([1, 2, 3]);
    });

    it("should tell what it supports", async () => {
      await ds.transactionOrThrow(async (tx) => {
        expect(tx.features).toMatchObject({
          transactions: false,
          savepoints: true,
          queryRetry: false,
        });
        expect(tx.getConnection()).not.toBe(connection);
      });
    });
  });

  describe("conflicts", () => {
    /** Two serializable transactions that both read, then write the same row. */
    const takeTwo = async (retry: boolean) => {
      const bothRead = [
        Promise.withResolvers<undefined>(),
        Promise.withResolvers<undefined>(),
      ];
      return await Promise.all(
        bothRead.map((read) =>
          ds.transaction(
            async (tx) => {
              const { data } = await tx.queryOneOrThrow(
                sql<Stock>`SELECT * FROM stock WHERE id = 1`
              );
              read.resolve(undefined);
              await Promise.all(bothRead.map(({ promise }) => promise));
              await tx.queryOrThrow(
                sql`UPDATE stock SET quantity = ${data.quantity - 1} WHERE id = 1`
              );
            },
            { isolationLevel: "serializable", retry }
          )
        )
      );
    };

    const getQuantity = async () => {
      const { data } = await ds.queryOneOrThrow(
        sql<Stock>`SELECT * FROM stock WHERE id = 1`
      );
      return data.quantity;
    };

    it("should be reported", async () => {
      const results = await takeTwo(false);
      const errors = results.flatMap(({ error }) => error ?? []);

      expect(errors).toMatchObject([{ code: "TRANSACTION_CONFLICT" }]);
      await expect(getQuantity()).resolves.toBe(9);
    });

    it("should be retried", async () => {
      const results = await takeTwo(true);

      expect(results.map(({ error }) => error)).toStrictEqual([
        undefined,
        undefined,
      ]);
      await expect(getQuantity()).resolves.toBe(8);
    });

    it("should be retried for a query", async () => {
      const conflict = sql`DO $$ BEGIN RAISE EXCEPTION 'x' USING ERRCODE = '40001'; END $$`;
      const once = await ds.query(conflict);
      const retried = await ds.query(conflict, {
        retry: { maxAttempts: 3, baseDelayMs: 1 },
      });

      expect(once.error?.code).toBe("QUERY_CONFLICT");
      expect(retried.error?.code).toBe("QUERY_CONFLICT");
      expect(retried.meta.getSpansByType("sql")).toMatchObject([
        { retries: 2 },
      ]);
    });
  });
});

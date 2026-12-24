import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

import { QErrors } from "@flowblade/core";
import type { Logger } from "@logtape/logtape";
import knex, { type Knex } from "knex";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { KnexDatasource } from "./knex-datasource.ts";

type Brand = { id: number; name: string };

let db: Knex;
let ds: KnexDatasource;

const createDb = async (): Promise<Knex> => {
  const instance = knex({
    client: "better-sqlite3",
    connection: { filename: ":memory:" },
    useNullAsDefault: true,
    // a single connection: a query escaping its transaction would hang
    pool: { min: 1, max: 1 },
  });
  await instance.raw(
    "create table brand (id integer primary key, name text not null)"
  );
  await instance("brand").insert([{ name: "a" }, { name: "b" }, { name: "c" }]);
  return instance;
};

describe("KnexDatasource", () => {
  beforeEach(async () => {
    db = await createDb();
    ds = new KnexDatasource({ connection: db, logParams: true });
  });

  afterEach(async () => {
    await db.destroy();
  });

  describe("query", () => {
    it("should return the rows and the meta of a select", async () => {
      const { data, error, meta } = await ds.query(
        ds.queryBuilder<Brand>("brand").select("id", "name").orderBy("id"),
        { name: "getBrands" }
      );

      expect(error).toBeUndefined();
      expect(data).toStrictEqual([
        { id: 1, name: "a" },
        { id: 2, name: "b" },
        { id: 3, name: "c" },
      ]);
      expect(meta.name).toBe("getBrands");

      const [span] = meta.getSpansByType("sql");

      expect(span?.sql).toBe(
        "select `id`, `name` from `brand` order by `id` asc"
      );
    });

    it("should wrap the row of first() in an array", async () => {
      const { data } = await ds.query(
        ds.queryBuilder<Brand>("brand").first().where("id", 2)
      );

      expect(data).toStrictEqual([{ id: 2, name: "b" }]);
    });

    it("should return no rows when first() doesn't match", async () => {
      const { data } = await ds.query(
        ds.queryBuilder<Brand>("brand").first().where("id", 99)
      );

      expect(data).toStrictEqual([]);
    });

    it("should report the affected rows of an update", async () => {
      const { data, meta } = await ds.query(
        ds.queryBuilder("brand").update({ name: "z" }).where("id", "<", 3)
      );

      expect(data).toStrictEqual([]);
      expect(meta.getSpansByType("sql")[0]?.affectedRows).toBe(2);
    });

    it("should return the rows of a returning clause", async () => {
      const { data } = await ds.query(
        ds.queryBuilder("brand").insert({ name: "d" }).returning("id")
      );

      expect(data).toStrictEqual([{ id: 4 }]);
    });

    it("should run raw queries (select and write)", async () => {
      const select = await ds.query<ReturnType<typeof db.raw>, Brand[]>(
        db.raw("select * from brand where id = ?", [1])
      );

      expect(select.data).toStrictEqual([{ id: 1, name: "a" }]);
      expect(select.meta.getSpansByType("sql")[0]?.params).toStrictEqual([1]);

      const write = await ds.query(
        db.raw("update brand set name = ? where id > ?", ["x", 1])
      );

      expect(write.data).toStrictEqual([]);
      expect(write.meta.getSpansByType("sql")[0]?.affectedRows).toBe(2);
    });

    it("should report a failing query without throwing", async () => {
      const { data, error, meta } = await ds.query(
        ds.queryBuilder("nope").select("*"),
        { name: "failing" }
      );

      expect(data).toBeUndefined();
      expect(error?.code).toBe("QUERY_FAILED");
      expect(error?.message).toContain("no such table: nope");
      expect(error?.cause).toBeInstanceOf(Error);
      expect(meta.name).toBe("failing");
      expect(meta.getSpansByType("sql")).toHaveLength(1);
    });

    it("should report an aborted query with the reason as cause", async () => {
      const reason = new Error("stop");
      const controller = new AbortController();
      const promise = ds.query(ds.queryBuilder("brand").select("*"), {
        signal: controller.signal,
      });
      controller.abort(reason);
      const { error } = await promise;

      expect(error?.code).toBe("ABORTED");
      expect(error?.cause).toBe(reason);

      // the connection is still usable once the ignored query settled
      const { data } = await ds.query(ds.queryBuilder("brand").select("id"));

      expect(data).toHaveLength(3);
    });

    it("should abort after the timeout of the query or the default one", async () => {
      const timeoutError = {
        code: "ABORTED",
        cause: expect.objectContaining({ name: "TimeoutError" }),
      };
      // better-sqlite3 is synchronous: fake a query that takes 200ms
      const slow = () =>
        Object.assign(ds.queryBuilder("brand").select("*"), {
          // oxlint-disable-next-line unicorn/no-thenable -- a Knex builder is a thenable
          then: (resolve: (rows: unknown[]) => void) => {
            setTimeout(() => {
              resolve([]);
            }, 200);
          },
        });
      const withDefault = new KnexDatasource({
        connection: db,
        defaultOptions: { query: { timeout: 10 } },
      });

      const byOption = await ds.query(slow(), { timeout: 10 });
      const byDefault = await withDefault.query(slow());
      const disabled = await withDefault.query(slow(), { timeout: Infinity });

      expect(byOption.error).toMatchObject(timeoutError);
      expect(byDefault.error).toMatchObject(timeoutError);
      expect(disabled.error).toBeUndefined();
    });

    it("should not run a query aborted while it waits for a connection", async () => {
      const started = Promise.withResolvers<undefined>();
      const release = Promise.withResolvers<undefined>();
      const onQuery = vi.fn<() => void>();
      // better-sqlite3 has a single connection
      const holding = ds.transaction(async () => {
        started.resolve(undefined);
        await release.promise;
      });
      await started.promise;
      const stream = ds.stream(ds.queryBuilder("brand").select("id"), {
        timeout: 10,
      });
      const [query, raw, streamed] = await Promise.all([
        ds.query(ds.queryBuilder("brand").insert({ name: "late" }), {
          timeout: 10,
        }),
        ds.query(ds.getConnection().raw("DELETE FROM brand"), { timeout: 10 }),
        Promise.allSettled([stream.next()]),
      ]);
      release.resolve(undefined);
      await holding;
      const brands = ds
        .queryBuilder("brand")
        .select("name")
        .on("query", onQuery);
      const { data } = await ds.query(brands, { timeout: 5000 });

      const aborted = {
        code: "ABORTED",
        cause: expect.objectContaining({ name: "TimeoutError" }) as unknown,
      };

      expect(query.error).toMatchObject(aborted);
      // it only waited
      expect(query.meta.getLatestSpan()).toMatchObject({
        timeMs: 0,
        acquireTimeMs: expect.any(Number) as unknown,
      });
      expect(raw.error).toMatchObject(aborted);
      expect(streamed).toMatchObject([{ status: "rejected", reason: aborted }]);
      expect(data).toHaveLength(3);
      expect(data).not.toContainEqual({ name: "late" });
      // the listeners of the query are kept
      expect(onQuery).toHaveBeenCalledOnce();
    });

    it("should not let Knex cancel the queries of a connectionPool", async () => {
      // like Postgres and MySQL
      const client = Object.assign(db.client as { config: Knex.Config }, {
        canCancelQuery: true,
      });
      const cancelled: unknown[] = [];
      db.on("query", ({ cancelOnTimeout }: { cancelOnTimeout: unknown }) => {
        cancelled.push(cancelOnTimeout);
      });
      const brands = ds.queryBuilder("brand").select("id");
      await ds.queryOrThrow(brands, { timeout: 5000 });
      client.config = { ...client.config, connectionPool: {} } as Knex.Config;
      await ds.queryOrThrow(brands, { timeout: 5000 });

      // it would connect to the default server: the connection is replaced
      expect(cancelled).toStrictEqual([true, false]);
    });

    it("should refuse an invalid timeout", async () => {
      const { error } = await ds.query(ds.queryBuilder("brand").select("*"), {
        timeout: -1,
      });

      expect(error?.code).toBe("QUERY_FAILED");
      expect(
        () =>
          new KnexDatasource({
            connection: db,
            defaultOptions: { query: { timeout: -1 } },
          })
      ).toThrow(/Invalid timeout '-1'/);
    });

    it.each(["query", "transaction"] as const)(
      "should refuse an invalid default retry (%s)",
      (kind) => {
        expect(
          () =>
            new KnexDatasource({
              connection: db,
              defaultOptions: { [kind]: { retry: { maxAttempts: 0 } } },
            })
        ).toThrow("retry.maxAttempts must be a positive integer, got 0");
      }
    );

    it("should run the query once when a signal is given", async () => {
      // Knex builders run their query on each `then()`
      const { error } = await ds.query(
        ds.queryBuilder("brand").insert({ name: "once" }),
        { signal: new AbortController().signal }
      );

      expect(error).toBeUndefined();

      const { data } = await ds.queryOrThrow(
        ds.queryBuilder("brand").select("id").where("name", "once")
      );

      expect(data).toHaveLength(1);
    });

    it("should report an already aborted signal", async () => {
      const { error } = await ds.query(ds.queryBuilder("brand").select("*"), {
        signal: AbortSignal.abort(),
      });

      expect(error?.code).toBe("ABORTED");
    });
  });

  describe("queryOrThrow", () => {
    it("should return the rows", async () => {
      const { data } = await ds.queryOrThrow(
        ds.queryBuilder<Brand>("brand").select("name").orderBy("id")
      );

      expect(data).toStrictEqual([{ name: "a" }, { name: "b" }, { name: "c" }]);
    });

    it("should throw a failing query with its cause", async () => {
      await expect(
        ds.queryOrThrow(ds.queryBuilder("nope").select("*"))
      ).rejects.toThrow("no such table: nope");
    });

    it("should use the onError factory of the default options", async () => {
      const custom = new KnexDatasource({
        connection: db,
        defaultOptions: {
          queryOrThrow: { onError: () => new RangeError("custom") },
        },
      });

      await expect(
        custom.queryOrThrow(custom.queryBuilder("nope").select("*"))
      ).rejects.toThrow(RangeError);
    });
  });

  describe("queryOne / queryOneOrThrow", () => {
    it("should return the row", async () => {
      const { data, error } = await ds.queryOne(
        ds.queryBuilder<Brand>("brand").select("*").where("id", 1)
      );

      expect(error).toBeUndefined();
      expect(data).toStrictEqual({ id: 1, name: "a" });
    });

    it("should return null without row", async () => {
      const { data, error } = await ds.queryOne(
        ds.queryBuilder<Brand>("brand").select("*").where("id", 99)
      );

      expect(error).toBeUndefined();
      expect(data).toBeNull();
    });

    it("should report too many results", async () => {
      const { error } = await ds.queryOne(
        ds.queryBuilder<Brand>("brand").select("*")
      );

      expect(error?.code).toBe("TOO_MANY_RESULTS");
    });

    it("should throw without row or with too many rows", async () => {
      await expect(
        ds.queryOneOrThrow(
          ds.queryBuilder<Brand>("brand").select("*").where("id", 99)
        )
      ).rejects.toBeInstanceOf(QErrors.NoResult);
      await expect(
        ds.queryOneOrThrow(ds.queryBuilder<Brand>("brand").select("*"))
      ).rejects.toMatchObject({
        code: "TOO_MANY_RESULTS",
        rowCount: 3,
      });
    });

    it("should return the row of queryOneOrThrow", async () => {
      const { data } = await ds.queryOneOrThrow(
        ds.queryBuilder<Brand>("brand").first().where("id", 3)
      );

      expect(data).toStrictEqual({ id: 3, name: "c" });
    });
  });

  describe("stream", () => {
    it("should stream the rows", async () => {
      const ids: number[] = [];
      for await (const row of ds.stream(
        ds.queryBuilder<Brand>("brand").select("id").orderBy("id")
      )) {
        ids.push(row.id);
      }

      expect(ids).toStrictEqual([1, 2, 3]);
    });

    it("should accept a chunkSize", async () => {
      const ids: number[] = [];
      for await (const row of ds.stream(
        ds.queryBuilder<Brand>("brand").select("id").orderBy("id"),
        { chunkSize: 1 }
      )) {
        ids.push(row.id);
      }

      expect(ids).toStrictEqual([1, 2, 3]);
    });

    it("should release the connection when leaving the loop early", async () => {
      for await (const row of ds.stream(
        ds.queryBuilder<Brand>("brand").select("id").orderBy("id")
      )) {
        expect(row.id).toBe(1);

        break;
      }
      // would hang (single connection pool) if the stream kept it
      const { data } = await ds.query(ds.queryBuilder("brand").select("id"));

      expect(data).toHaveLength(3);
    });

    it("should throw a failing query with its cause", async () => {
      const consume = async () => {
        for await (const _row of ds.stream(
          ds.queryBuilder("nope").select("*")
        )) {
          // nothing
        }
      };

      await expect(consume()).rejects.toThrow(/no such table: nope/);
      await expect(consume()).rejects.toBeInstanceOf(QErrors.QueryFailed);
    });

    it("should throw when the signal is already aborted", async () => {
      const consume = async () => {
        for await (const _row of ds.stream(
          ds.queryBuilder("brand").select("*"),
          {
            signal: AbortSignal.abort(new Error("stop")),
          }
        )) {
          // nothing
        }
      };

      await expect(consume()).rejects.toThrow(/stop/);
      await expect(consume()).rejects.toBeInstanceOf(QErrors.Aborted);
    });

    it("should throw an Aborted error with the reason as cause when aborted while streaming", async () => {
      const controller = new AbortController();
      const reason = new Error("stop");
      let error: unknown;
      try {
        for await (const _row of ds.stream(
          ds.queryBuilder("brand").select("*"),
          { signal: controller.signal }
        )) {
          controller.abort(reason);
        }
      } catch (error_) {
        error = error_;
      }

      expect(error).toBeInstanceOf(QErrors.Aborted);
      expect((error as Error).cause).toBe(reason);
    });

    describe("timeout", () => {
      // better-sqlite3 is synchronous: fake a stream stalled after a row
      const createStalled = () => {
        const readable = new Readable({ objectMode: true, read: () => {} });
        readable.push({ id: 1 });
        const query = Object.assign(ds.queryBuilder("brand").select("id"), {
          stream: () => readable,
        });
        return { query, readable };
      };
      const timeoutError = {
        code: "ABORTED",
        cause: expect.objectContaining({ name: "TimeoutError" }),
      };

      it("should stop a stalled stream, by option or by default", async () => {
        const withDefault = new KnexDatasource({
          connection: db,
          defaultOptions: { stream: { timeout: 50 } },
        });
        const byOption = createStalled();
        const byDefault = createStalled();

        await expect(
          Array.fromAsync(ds.stream(byOption.query, { timeout: 50 }))
        ).rejects.toMatchObject(timeoutError);
        await expect(
          Array.fromAsync(withDefault.stream(byDefault.query))
        ).rejects.toMatchObject(timeoutError);
        expect(byOption.readable.destroyed).toBe(true);
        expect(byDefault.readable.destroyed).toBe(true);
      });

      it("should not use the default timeout of the queries", async () => {
        const withDefault = new KnexDatasource({
          connection: db,
          defaultOptions: { query: { timeout: 1 } },
        });
        const { query, readable } = createStalled();
        const rows = Array.fromAsync(withDefault.stream(query));
        await sleep(30);
        readable.push(null);

        await expect(rows).resolves.toStrictEqual([{ id: 1 }]);
      });
    });
  });

  describe("logParams", () => {
    it("should keep the params in the meta", async () => {
      const { meta } = await ds.query(
        ds.queryBuilder("brand").select("*").where("id", 2)
      );

      expect(meta.getSpansByType("sql")[0]?.params).toStrictEqual([2]);
    });

    describe("when false", () => {
      const secret = "secret-value-123";
      let logs: string[];
      let logger: Logger;
      let safeDs: KnexDatasource;

      beforeEach(async () => {
        logs = [];
        const log = (...args: unknown[]) => {
          logs.push(JSON.stringify(args));
        };
        logger = {
          debug: log,
          info: log,
          warn: log,
          error: log,
        } as unknown as Logger;
        safeDs = new KnexDatasource({
          connection: db,
          logParams: false,
          logger,
        });
        await db("brand").insert({ id: 50, name: secret });
      });

      it("should keep bound values out of the logs and the error message", async () => {
        const { error, meta } = await safeDs.query(
          safeDs.queryBuilder("brand").insert({ id: 50, name: secret })
        );

        expect(error?.code).toBe("QUERY_FAILED");
        expect(error?.message).not.toContain(secret);
        expect(logs.join("\n")).not.toContain(secret);
        // the driver error and the meta keep the details
        expect(String((error?.cause as Error | undefined)?.message)).toContain(
          secret
        );
        expect(meta.getSpansByType("sql")[0]?.params).toContain(secret);
      });

      it("should keep bound values out of the logs of a failed isTransactionConflict", async () => {
        const badDs = new KnexDatasource({
          connection: db,
          logParams: false,
          logger,
          isTransactionConflict: (error) => {
            throw error;
          },
        });
        const { error } = await badDs.query(
          badDs.queryBuilder("brand").insert({ id: 50, name: secret })
        );

        expect(error?.code).toBe("QUERY_FAILED");
        expect(logs.join("\n")).toContain("isTransactionConflict failed");
        expect(logs.join("\n")).not.toContain(secret);
      });

      it("should keep bound values out of the transaction logs", async () => {
        const result = await safeDs.transaction(async (tx) => {
          await tx.queryOrThrow(
            tx.queryBuilder("brand").insert({ id: 50, name: secret })
          );
        });

        expect(result.error).toBeDefined();
        expect(result.error?.message).not.toContain(secret);
        expect(logs.join("\n")).not.toContain(secret);
      });
    });
  });
});

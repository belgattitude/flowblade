/* oxlint-disable promise/prefer-await-to-callbacks -- the api of the drivers */
import {
  CamelCasePlugin,
  type Dialect,
  Kysely,
  MysqlDialect,
  type MysqlPool,
  PostgresDialect,
  type PostgresPool,
  sql,
} from "kysely";
import { describe, expect, it, vi } from "vitest";

import { KyselyDatasource } from "../datasource/kysely-datasource.ts";
import { getColumnsCapture } from "../internal/capture-columns.ts";
import { withColumnModel } from "./with-column-model.ts";

/** A private field, like a driver can have: `this` must be the client. */
class PgClient {
  #released = 0;
  readonly query = vi.fn<(text: string) => Promise<unknown>>(
    async (text) =>
      await Promise.resolve({
        command: "SELECT",
        rowCount: 1,
        rows: text.includes("1 = 0") ? [] : [{ [text.split(" ").at(-1)!]: 1 }],
        fields: text.startsWith("select")
          ? [{ name: "first_id", dataTypeID: 23 }]
          : [],
      })
  );
  release(): void {
    this.#released += 1;
  }
  getReleased(): number {
    return this.#released;
  }
}

class PgPool {
  readonly client = new PgClient();
  readonly options = {};
  connect(callback?: (error: unknown, client: PgClient) => void): unknown {
    return callback === undefined
      ? Promise.resolve(this.client)
      : callback(undefined, this.client);
  }
  readonly end = vi.fn<() => Promise<void>>();
}

const createDatasource = (dialect: Dialect) =>
  new KyselyDatasource({ connection: new Kysely<unknown>({ dialect }) });

const createPostgres = (pool: PgPool) =>
  createDatasource(
    new PostgresDialect({
      pool: withColumnModel(pool as unknown as PostgresPool),
    })
  );

const select = sql.raw("select 1 as first_id");

describe("withColumnModel", () => {
  describe("pg", () => {
    it("should give the columns of the results", async () => {
      const pool = new PgPool();
      const ds = createPostgres(pool);
      const { data, meta } = await ds.query(select);

      expect(data).toStrictEqual([{ first_id: 1 }]);
      expect(meta.columnModel?.columns).toStrictEqual([
        {
          id: "first_id",
          type: { kind: "number", integer: true },
          source: { sqlType: "int4", typeId: 23 },
        },
      ]);
      expect(pool.client.getReleased()).toBe(1);

      const { meta: empty } = await ds.query(sql.raw("select 1 where 1 = 0"));

      expect(empty.columnModel?.ids()).toStrictEqual(["first_id"]);
    });

    it("should have no model without the wrapper, or without columns", async () => {
      const pool = new PgPool();
      const plain = createDatasource(
        new PostgresDialect({ pool: pool as unknown as PostgresPool })
      );

      const { meta: plainMeta } = await plain.query(select);

      expect(plainMeta.columnModel).toBeUndefined();

      const wrapped = createPostgres(pool);
      const { error, meta } = await wrapped.query(sql.raw("delete from t"));

      expect(error).toBeUndefined();
      expect(meta.columnModel).toBeUndefined();
    });

    it("should not give the columns of another query", async () => {
      const pool = new PgPool();
      const ds = createPostgres(pool);
      const first = Promise.withResolvers<unknown>();
      pool.client.query.mockImplementationOnce(async () => await first.promise);
      const firstResult = ds.query(sql.raw("select slow"));
      await vi.waitFor(() => {
        expect(pool.client.query).toHaveBeenCalledOnce();
      });
      // runs and ends during the first one
      const { meta: second } = await ds.query(select);
      first.resolve({
        rows: [{ slow: "a" }],
        fields: [{ name: "slow", dataTypeID: 25 }],
      });

      expect(second.columnModel?.ids()).toStrictEqual(["first_id"]);

      const { meta } = await firstResult;

      expect(meta.columnModel?.ids()).toStrictEqual(["slow"]);
    });

    it("should not read the columns of a query run without the datasource", async () => {
      const pool = new PgPool();
      const ds = createPostgres(pool);
      const captures: unknown[] = [];
      pool.client.query.mockImplementation(async () => {
        captures.push(getColumnsCapture() !== undefined);
        return await Promise.resolve({ rows: [], fields: [] });
      });
      await ds.query(select);
      await select.execute(ds.getConnection());

      expect(captures).toStrictEqual([true, false]);
    });

    it("should follow a plugin renaming the columns", async () => {
      const db = createPostgres(new PgPool()).getConnection();
      const ds = new KyselyDatasource({
        connection: db.withPlugin(new CamelCasePlugin()),
      });
      const { data, meta } = await ds.query(select);

      expect(data).toStrictEqual([{ firstId: 1 }]);
      expect(meta.columnModel?.ids()).toStrictEqual(["firstId"]);

      const { meta: empty } = await ds.query(sql.raw("select 1 where 1 = 0"));

      expect(empty.columnModel).toBeUndefined();
    });

    it("should skip the model with includeColumns: false", async () => {
      const pool = new PgPool();
      const connection = createPostgres(pool).getConnection();
      const ds = new KyselyDatasource({
        connection,
        defaultOptions: { query: { includeColumns: false } },
      });

      const { meta: byDefault } = await ds.query(select);

      expect(byDefault.columnModel).toBeUndefined();

      const { meta } = await ds.query(select, { includeColumns: true });

      expect(meta.columnModel?.ids()).toStrictEqual(["first_id"]);

      const { meta: skipped } = await createPostgres(pool).query(select, {
        includeColumns: false,
      });

      expect(skipped.columnModel).toBeUndefined();
    });

    it("should return the errors of the driver", async () => {
      const pool = new PgPool();
      const ds = createPostgres(pool);
      const cause = new Error("relation does not exist");
      pool.client.query.mockRejectedValueOnce(cause);
      const { error } = await ds.query(select);

      expect(error).toMatchObject({ code: "QUERY_FAILED", cause });
      expect(pool.client.getReleased()).toBe(1);
    });

    it("should keep the rest of the pool", () => {
      const pool = new PgPool();
      const wrapped = withColumnModel(pool as unknown as PostgresPool);

      expect(wrapped).toBeInstanceOf(PgPool);
      expect(wrapped.options).toBe(pool.options);

      // the callback style isn't lost: its client would never be released
      const onClient = vi.fn<(error: unknown, client: PgClient) => void>();
      (wrapped as unknown as PgPool).connect(onClient);

      expect(onClient).toHaveBeenCalledExactlyOnceWith(undefined, pool.client);
    });
  });

  describe("mysql2", () => {
    type Callback = (...args: unknown[]) => void;
    const createMysql = (respond: (callback: Callback) => void) => {
      const connection = {
        threadId: 1,
        release: vi.fn<() => void>(),
        query: (_sql: string, _parameters: unknown, callback: Callback) => {
          respond(callback);
        },
      };
      const pool = {
        getConnection: (callback: Callback) => {
          callback(null, connection);
        },
        end: (callback: Callback) => {
          callback();
        },
      };
      return {
        connection,
        ds: createDatasource(
          new MysqlDialect({
            pool: withColumnModel(pool as unknown as MysqlPool),
          })
        ),
      };
    };

    it("should give the columns of the results", async () => {
      const { ds, connection } = createMysql((respond) => {
        respond(null, [{ id: 1 }], [{ name: "id", columnType: 8 }]);
      });
      const { data, meta } = await ds.query(sql.raw("select id"));

      expect(data).toStrictEqual([{ id: 1 }]);
      expect(meta.columnModel?.columns).toStrictEqual([
        {
          id: "id",
          type: { kind: "bigint", as: "number" },
          source: { sqlType: "bigint", typeId: 8 },
        },
      ]);
      expect(connection.release).toHaveBeenCalledOnce();
    });

    it("should have no model for a write", async () => {
      const { ds } = createMysql((respond) => {
        respond(null, { affectedRows: 1, changedRows: 0, insertId: 1 });
      });
      const { error, meta } = await ds.query(sql.raw("delete from t"));

      expect(error).toBeUndefined();
      expect(meta.columnModel).toBeUndefined();
    });

    it("should return the errors of the driver", async () => {
      const cause = new Error("no such table");
      const { ds, connection } = createMysql((respond) => {
        respond(cause);
      });
      const { error } = await ds.query(sql.raw("select id"));

      expect(error).toMatchObject({ code: "QUERY_FAILED", cause });
      expect(connection.release).toHaveBeenCalledOnce();
    });

    it("should return the error of a pool without a connection", async () => {
      const cause = new Error("Too many connections");
      const ds = createDatasource(
        new MysqlDialect({
          pool: withColumnModel({
            getConnection: (callback: Callback) => {
              callback(cause);
            },
          } as unknown as MysqlPool),
        })
      );
      const { error } = await ds.query(sql.raw("select id"));

      expect(error).toMatchObject({ cause });
    });
  });

  it("should refuse something else", () => {
    expect(() => withColumnModel({} as MysqlPool)).toThrow(TypeError);
  });
});

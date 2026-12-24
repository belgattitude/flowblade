/* oxlint-disable promise/prefer-await-to-callbacks, unicorn/prefer-event-target -- the api of the drivers */
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

import {
  Kysely,
  MysqlDialect,
  type MysqlPool,
  PostgresDialect,
  type PostgresPool,
} from "kysely";
import { describe, expect, it, vi } from "vitest";

import { KyselyDatasource } from "../datasource/kysely-datasource.ts";
import { withColumnModel } from "../utils/with-column-model.ts";
import { endLostCursor } from "./end-lost-streams.ts";

type Db = { stock: { id: number } };
type Row = { id: number };

const lostError = Object.assign(new Error("Connection lost"), { fatal: true });

const collect = async (
  ds: KyselyDatasource<Db>,
  onRow?: (row: Row) => unknown
): Promise<Row[]> => {
  const rows: Row[] = [];
  const stream = ds.stream(ds.queryBuilder.selectFrom("stock").select("id"));
  for await (const row of stream) {
    rows.push(row);
    await onRow?.(row);
  }
  return rows;
};

describe("a stream losing its connection", () => {
  describe("pg", () => {
    const never = async (): Promise<never> =>
      await Promise.withResolvers<never>().promise;

    const setup = () => {
      const read = vi.fn<(count: number) => Promise<Row[]>>(never);
      const close =
        vi.fn<(callback?: () => void) => Promise<undefined> | undefined>(never);
      class Cursor {
        readonly submit = vi.fn<() => void>();
        readonly read = read;
        readonly close = close;
      }
      const client = Object.assign(new EventEmitter(), {
        query: vi.fn<(cursor: Cursor) => Cursor>((cursor) => cursor),
        release: vi.fn<() => void>(),
      });
      const pool = withColumnModel({
        connect: async () => await Promise.resolve(client),
        options: {},
      } as unknown as PostgresPool);
      const ds = new KyselyDatasource<Db>({
        connection: new Kysely({
          dialect: new PostgresDialect({ pool, cursor: Cursor as never }),
        }),
      });
      return { client, close, Cursor, ds, pool, read };
    };

    it("should fail with the error of the read, without waiting for the close", async () => {
      const { client, ds, read } = setup();
      const pending = Promise.withResolvers<Row[]>();
      read.mockImplementationOnce(async () => await pending.promise);
      const consuming = collect(ds);
      consuming.catch(() => undefined);
      await vi.waitFor(() => {
        expect(read).toHaveBeenCalledOnce();
      });
      const reason = new Error("terminating connection");
      client.emit("error", lostError);
      pending.reject(reason);

      await expect(consuming).rejects.toMatchObject({
        code: "QUERY_FAILED",
        cause: reason,
      });
      expect(client.release).toHaveBeenCalledOnce();
    });

    it.each([
      ["error", lostError, "Connection lost"],
      ["end", undefined, "The connection was closed"],
    ])(
      "should fail when the read never answers, on '%s'",
      async (event, error, message) => {
        const { client, ds, read } = setup();
        const consuming = collect(ds);
        consuming.catch(() => undefined);
        await vi.waitFor(() => {
          expect(read).toHaveBeenCalledOnce();
        });
        client.emit(event, error);

        await expect(consuming).rejects.toMatchObject({
          code: "QUERY_FAILED",
          cause: expect.objectContaining({ message }) as unknown,
        });
        expect(client.release).toHaveBeenCalledOnce();
      }
    );

    it("should let the cursor answer first when the connection is lost between two reads", async () => {
      const { client, ds, read } = setup();
      // like pg-cursor: it answers in the next turn once every row is received
      const inNextTurn = async (rows: Row[]): Promise<Row[]> => {
        const { promise, resolve } = Promise.withResolvers<Row[]>();
        setImmediate(resolve, rows);
        return await promise;
      };
      read
        .mockImplementationOnce(async () => await inNextTurn([{ id: 1 }]))
        .mockImplementationOnce(async () => await inNextTurn([]));

      await expect(
        collect(ds, () => {
          client.emit("error", lostError);
        })
      ).resolves.toStrictEqual([{ id: 1 }]);
    });

    it("should end a loop left after the loss", async () => {
      const { client, ds, read } = setup();
      read.mockResolvedValueOnce([{ id: 1 }, { id: 2 }]);
      const rows: Row[] = [];
      const stream = ds.stream(
        ds.queryBuilder.selectFrom("stock").select("id")
      );
      for await (const row of stream) {
        rows.push(row);
        client.emit("error", lostError);
        break;
      }

      expect(rows).toStrictEqual([{ id: 1 }]);
      expect(client.release).toHaveBeenCalledOnce();
    });

    it("should still wait for the close when the connection works", async () => {
      const { client, close, ds, read } = setup();
      const closed = Promise.withResolvers<undefined>();
      close.mockImplementationOnce(async () => await closed.promise);
      read.mockResolvedValueOnce([{ id: 1 }]).mockResolvedValueOnce([]);
      const consuming = collect(ds);
      await vi.waitFor(() => {
        expect(close).toHaveBeenCalledOnce();
      });
      await sleep(20);

      expect(client.release).not.toHaveBeenCalled();

      closed.resolve(undefined);

      await expect(consuming).resolves.toStrictEqual([{ id: 1 }]);
      expect(client.release).toHaveBeenCalledOnce();
    });

    it("should not stop the process when a connection in use is lost", async () => {
      const { client, pool } = setup();
      await pool.connect();

      // an EventEmitter throws without a listener
      expect(() => client.emit("error", lostError)).not.toThrow();
    });

    it("should not listen again when the connection is reused", async () => {
      const { client, close, ds, read } = setup();
      close.mockResolvedValue(undefined);
      const run = async () => {
        read.mockResolvedValueOnce([]);
        await collect(ds);
      };

      await run();
      const count = client.listenerCount("error");
      await run();
      await run();

      expect(client.listenerCount("error")).toBe(count);
    });

    it("should stop listening after each read and close", async () => {
      const stop = vi.fn<() => void>();
      const onLost = vi.fn<() => () => void>(() => stop);
      const cursor = {
        submit: undefined,
        read: async () => await Promise.resolve([]),
        close: async () => await Promise.reject(new Error("failed")),
      };
      endLostCursor(cursor, { onLost });
      await cursor.read();
      await cursor.read();

      expect(onLost).toHaveBeenCalledTimes(2);
      expect(stop).toHaveBeenCalledTimes(2);

      await expect(cursor.close()).rejects.toThrow("failed");
      expect(stop).toHaveBeenCalledTimes(3);
    });

    it("should leave the callbacks of a cursor alone", async () => {
      const { client, close, Cursor, pool } = setup();
      close.mockImplementationOnce((callback) => {
        callback?.();
        return undefined;
      });
      const callback = vi.fn<() => void>();
      const wrapped = await pool.connect();
      const cursor = new Cursor();
      void wrapped.query(cursor as never);

      expect(cursor.close(callback)).toBeUndefined();
      expect(callback).toHaveBeenCalledOnce();

      client.emit("error", lostError);

      expect(callback).toHaveBeenCalledOnce();
    });
  });

  describe("mysql2", () => {
    const setup = () => {
      const rows = new Readable({ objectMode: true, read: () => undefined });
      const stream = vi.fn<() => Readable>(() => rows);
      const command = Object.assign(new EventEmitter(), { stream });
      const connection = Object.assign(new EventEmitter(), {
        query: vi.fn<() => typeof command>(() => command),
        release: vi.fn<() => void>(),
      });
      // the one of the pool, which drops the connection
      connection.on("error", () => undefined);
      const ds = new KyselyDatasource<Db>({
        connection: new Kysely({
          dialect: new MysqlDialect({
            pool: withColumnModel({
              getConnection: (
                callback: (error: unknown, value: unknown) => void
              ) => {
                callback(null, connection);
              },
              end: () => undefined,
            } as unknown as MysqlPool),
          }),
        }),
      });
      return { command, connection, ds, rows, stream };
    };

    it("should fail a stream waiting for its rows", async () => {
      const { connection, ds, rows, stream } = setup();
      const consuming = collect(ds);
      consuming.catch(() => undefined);
      await vi.waitFor(() => {
        expect(stream).toHaveBeenCalledOnce();
      });
      connection.emit("error", lostError);

      await expect(consuming).rejects.toMatchObject({
        code: "QUERY_FAILED",
        cause: lostError,
      });
      expect(rows.destroyed).toBe(true);
      expect(connection.release).toHaveBeenCalledOnce();
    });

    it("should fail when the connection was lost before the stream", async () => {
      const { command, connection, ds } = setup();
      // like mysql2: it's told at once
      connection.query.mockImplementationOnce(() => {
        connection.emit("error", lostError);
        return command;
      });

      await expect(collect(ds)).rejects.toMatchObject({ cause: lostError });
    });

    it("should ignore an error keeping the connection", async () => {
      const { connection, ds, rows, stream } = setup();
      const consuming = collect(ds);
      await vi.waitFor(() => {
        expect(stream).toHaveBeenCalledOnce();
      });
      connection.emit("error", new Error("a warning"));
      rows.push({ id: 1 });
      // apart: the auto fix of the linter merges two calls of push()
      await sleep(1);
      rows.push(null);

      await expect(consuming).resolves.toStrictEqual([{ id: 1 }]);
    });

    it("should still give the rows received before the loss, when none is missing", async () => {
      const { command, connection, ds, rows } = setup();
      for (const id of [1, 2, 3]) {
        rows.push({ id });
      }
      const consuming = collect(ds, async ({ id }) => {
        if (id === 1) {
          rows.push(null);
          command.emit("end");
          connection.emit("error", lostError);
          await sleep(5);
        }
      });

      await expect(consuming).resolves.toStrictEqual([
        { id: 1 },
        { id: 2 },
        { id: 3 },
      ]);
    });

    it("should forget the stream once closed", async () => {
      const { connection, ds, rows } = setup();
      rows.push(null);
      await collect(ds);
      const destroy = vi.spyOn(rows, "destroy");
      connection.emit("error", lostError);

      expect(destroy).not.toHaveBeenCalled();
    });
  });
});

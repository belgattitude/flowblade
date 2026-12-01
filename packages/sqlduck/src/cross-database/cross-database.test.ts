import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { DuckDBInstance } from "@duckdb/node-api";
import type { DuckDBConnection } from "@duckdb/node-api";
import { QErrors } from "@flowblade/core";
import type { DatasourceInterface } from "@flowblade/core";
import type { DuckdbDatasource } from "@flowblade/source-duckdb";
import { sql } from "@flowblade/sql-tag";
import type { Kysely } from "kysely";
import { describe, expect, vi } from "vitest";
import * as z from "zod";

import { createDummyKyselyDb } from "#tests/utils/create-dummy-kysely-db.ts";
import { createDuckTest } from "#tests/utils/duck-test.ts";

import { DuckMemory } from "../helpers/duck-memory.ts";
import { NativeChunkAppenderStrategy } from "../loader/strategies/native-chunk-appender/native-chunk-appender-strategy.ts";
import { CrossDatabase } from "./cross-database.ts";
import { kyselySource } from "./kysely-source.ts";

const it = createDuckTest();

type PgDB = { user: { id: number; name: string } };
type MssqlDB = { order: { user_id: number; total: number } };

/**
 * The dummy driver returns no rows: `stream` is replaced by fake rows.
 */
/**
 * Fake of a flowblade datasource with a query builder (ie: `KyselyDatasource`).
 * The dummy driver returns no rows: `stream` yields fake rows.
 */
const createFakeDatasource = <
  TDatabase extends Record<string, Record<string, unknown>>,
>(
  type: "postgresql" | "mssql",
  stream: () => AsyncGenerator
) => {
  const db = createDummyKyselyDb<TDatabase>(type);
  return {
    queryBuilder: db,
    stream: vi.fn<typeof stream>(stream),
  } as unknown as DatasourceInterface & {
    queryBuilder: Kysely<TDatabase>;
    stream: ReturnType<typeof vi.fn>;
  };
};

const createDatasources = (options?: {
  users?: () => AsyncGenerator<{ id: number; name: string }>;
  orders?: () => AsyncGenerator<{ user_id: number; total: number }>;
}) => {
  return {
    dsPg: createFakeDatasource<PgDB>(
      "postgresql",
      options?.users ??
        async function* users() {
          yield { id: 1, name: "a" };
          yield { id: 2, name: "b" };
        }
    ),
    dsMssql: createFakeDatasource<MssqlDB>(
      "mssql",
      options?.orders ??
        async function* orders() {
          yield { user_id: 1, total: 10 };
          yield { user_id: 1, total: 5 };
          yield { user_id: 2, total: 7 };
        }
    ),
  };
};

const createSources = (ds: ReturnType<typeof createDatasources>) => {
  return {
    users: kyselySource(ds.dsPg, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    }),
    orders: kyselySource(ds.dsMssql, {
      query: (qb) => qb.selectFrom("order").select(["user_id", "total"]),
      schema: z.strictObject({ user_id: z.int32(), total: z.int32() }),
    }),
  };
};

const countMaterializedTables = async (
  conn: DuckDBConnection
): Promise<number> => {
  const reader = await conn.runAndReadAll(
    "SELECT count(*) AS count FROM duckdb_tables() WHERE table_name LIKE '\\_mat\\_%' ESCAPE '\\'"
  );
  return Number(reader.getRowObjectsJS()[0]?.count);
};

describe("CrossDatabase", () => {
  type Row = { name: string; total: number };
  const joinQuery = ({
    dsDuck,
    ref,
  }: {
    dsDuck: DuckdbDatasource;
    ref: {
      users: ReturnType<typeof sql.raw>;
      orders: ReturnType<typeof sql.raw>;
    };
  }) =>
    dsDuck.query(sql<Row>`
      SELECT u.name, CAST(sum(o.total) AS INTEGER) AS total
      FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
      GROUP BY 1 ORDER BY 1`);

  it("joins sources of different datasources and drops the tables", async ({
    conn,
  }) => {
    const ds = createDatasources();
    const cross = new CrossDatabase({ duckdb: conn });

    const result = await cross.query({
      sources: createSources(ds),
      query: joinQuery,
    });

    expect(result.error).toBeUndefined();
    expect(result.data).toStrictEqual([
      { name: "a", total: 15 },
      { name: "b", total: 7 },
    ]);
    const spans = result.meta.getSpansByType("materialization");
    expect(spans).toHaveLength(2);
    expect(spans.map((span) => span.affectedRows)).toStrictEqual([2, 3]);
    expect(spans[0]?.tableName).toMatch(/^_mat_users_/);
    expect(spans[1]?.tableName).toMatch(/^_mat_orders_/);
    expect(result.meta.getSpans().map((span) => span.type)).toStrictEqual([
      "materialization",
      "materialization",
      "sql",
    ]);
    expect(ds.dsPg.stream).toHaveBeenCalledOnce();
    expect(ds.dsMssql.stream).toHaveBeenCalledOnce();
    await expect(countMaterializedTables(conn)).resolves.toBe(0);
  });

  it("loads sources concurrently and with the given strategy", async ({
    conn,
  }) => {
    const ds = createDatasources();
    const strategy = new NativeChunkAppenderStrategy({ chunkSize: 512 });
    const open = vi.spyOn(strategy, "open");
    const cross = new CrossDatabase({ duckdb: conn, strategy, concurrency: 2 });

    const result = await cross.query({
      sources: createSources(ds),
      query: joinQuery,
    });

    expect(result.error).toBeUndefined();
    expect(result.data).toHaveLength(2);
    expect(open).toHaveBeenCalledTimes(2);
    expect(ds.dsPg.stream).toHaveBeenCalledWith(expect.anything(), {
      chunkSize: 512,
      signal: expect.any(AbortSignal),
    });
    await expect(countMaterializedTables(conn)).resolves.toBe(0);
  });

  it("returns an error and drops the tables when a source fails", async ({
    conn,
  }) => {
    const ds = createDatasources({
      // eslint-disable-next-line require-yield
      orders: async function* orders() {
        throw new Error("mssql is down");
      },
    });
    const cross = new CrossDatabase({ duckdb: conn, concurrency: 2 });
    const query = vi.fn<typeof joinQuery>(joinQuery);

    const result = await cross.query({
      sources: createSources(ds),
      query,
    });

    expect(result.error?.code).toBe("QUERY_FAILED");
    expect(result.error?.message).toMatch(
      /Can't materialize source 'orders' into table _mat_orders_\w+ - .*mssql is down/
    );
    expect(query).not.toHaveBeenCalled();
    await expect(countMaterializedTables(conn)).resolves.toBe(0);
  });

  describe("abort", () => {
    it("returns ABORTED with the reason when the signal is already aborted", async ({
      conn,
    }) => {
      const ds = createDatasources();
      const cross = new CrossDatabase({ duckdb: conn });
      const reason = new Error("stop");

      const result = await cross.query({
        sources: createSources(ds),
        query: joinQuery,
        signal: AbortSignal.abort(reason),
      });

      expect(result.error?.code).toBe("ABORTED");
      expect(result.error?.cause).toBe(reason);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("returns ABORTED when aborted while a source is streaming", async ({
      conn,
    }) => {
      const controller = new AbortController();
      const ds = createDatasources({
        orders: async function* orders() {
          yield { user_id: 1, total: 10 };
          controller.abort(new Error("client left"));
          yield { user_id: 1, total: 5 };
        },
      });
      const cross = new CrossDatabase({ duckdb: conn });
      const query = vi.fn<typeof joinQuery>(joinQuery);

      const result = await cross.query({
        sources: createSources(ds),
        query,
        signal: controller.signal,
      });

      expect(result.error?.code).toBe("ABORTED");
      expect(query).not.toHaveBeenCalled();
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });
  });

  describe("stream", () => {
    const streamUsers = ({
      dsDuck,
      ref,
    }: {
      dsDuck: DuckdbDatasource;
      ref: { users: ReturnType<typeof sql.raw> };
    }) =>
      dsDuck.stream(
        sql<{ id: number }>`SELECT id FROM ${ref.users} ORDER BY id`
      );

    it("streams the rows then drops the tables", async ({ conn }) => {
      const cross = new CrossDatabase({ duckdb: conn });
      const rows: { id: number }[] = [];

      for await (const row of cross.stream({
        sources: createSources(createDatasources()),
        query: (context) => streamUsers(context),
      })) {
        rows.push(row);
      }

      expect(rows).toStrictEqual([{ id: 1 }, { id: 2 }]);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    // a stream left open blocks its connection ("Resource In Use Error")
    const expectConnectionUsable = async (conn: DuckDBConnection) => {
      const reader = await conn.runAndReadAll("SELECT 1 AS x");
      expect(reader.getRowObjectsJS()).toStrictEqual([{ x: 1 }]);
    };

    it("drops the tables and frees the connection on break", async ({
      conn,
    }) => {
      const cross = new CrossDatabase({ duckdb: conn });

      for await (const row of cross.stream({
        sources: createSources(createDatasources()),
        query: streamUsers,
      })) {
        expect(row).toStrictEqual({ id: 1 });
        break;
      }

      await expect(countMaterializedTables(conn)).resolves.toBe(0);
      await expectConnectionUsable(conn);
    });

    it("drops the tables and frees the connection when the loop body throws", async ({
      conn,
    }) => {
      const cross = new CrossDatabase({ duckdb: conn });

      await expect(
        (async () => {
          for await (const row of cross.stream({
            sources: createSources(createDatasources()),
            query: streamUsers,
          })) {
            expect(row).toStrictEqual({ id: 1 });
            throw new Error("consumer failed");
          }
        })()
      ).rejects.toThrow("consumer failed");

      await expect(countMaterializedTables(conn)).resolves.toBe(0);
      await expectConnectionUsable(conn);
    });

    it("throws QueryFailed when a source fails", async ({ conn }) => {
      const ds = createDatasources({
        // eslint-disable-next-line require-yield
        users: async function* users() {
          throw new Error("pg is down");
        },
      });
      const cross = new CrossDatabase({ duckdb: conn });

      const error = await Array.fromAsync(
        cross.stream({ sources: createSources(ds), query: streamUsers })
      ).catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.QueryFailed);
      expect((error as Error).message).toMatch(
        /Can't materialize source 'users'.*pg is down/
      );
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("throws Aborted with the reason when aborted", async ({ conn }) => {
      const cross = new CrossDatabase({ duckdb: conn });
      const reason = new Error("stop");

      const error = await Array.fromAsync(
        cross.stream({
          sources: createSources(createDatasources()),
          query: streamUsers,
          signal: AbortSignal.abort(reason),
        })
      ).catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.Aborted);
      expect((error as Error).cause).toBe(reason);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });
  });

  it("rejects invalid sources", async ({ conn }) => {
    const ds = createDatasources();
    const cross = new CrossDatabase({ duckdb: conn });
    const { users } = createSources(ds);
    const query = vi.fn<typeof joinQuery>(joinQuery);

    const empty = await cross.query({ sources: {}, query: query as never });
    expect(empty.error?.message).toBe("At least one source is required");
    const invalid = await cross.query({
      sources: { "bad alias": users },
      query: query as never,
    });
    expect(invalid.error?.message).toMatch(/Invalid source alias 'bad alias'/);
    expect(query).not.toHaveBeenCalled();
  });

  it("validates the constructor params", ({ conn }) => {
    expect(() => new CrossDatabase({ duckdb: conn, concurrency: 0 })).toThrow(
      /concurrency/
    );
    expect(
      () =>
        new CrossDatabase({
          duckdb: conn,
          storage: { database: "bad name" },
        })
    ).toThrow(/Invalid database name/);
  });

  describe("exports", () => {
    const totals = ({
      ref,
    }: {
      ref: {
        users: ReturnType<typeof sql.raw>;
        orders: ReturnType<typeof sql.raw>;
      };
    }) => sql`
      SELECT u.name, CAST(sum(o.total) AS INTEGER) AS total
      FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
      GROUP BY 1 ORDER BY 1`;

    const withDirectory = async (fn: (directory: string) => Promise<void>) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), "cross-export-"));
      try {
        await fn(directory);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    };

    it("exports the join of the sources to a file", async ({ conn }) => {
      await withDirectory(async (directory) => {
        const file = path.join(directory, "totals.csv");
        const cross = new CrossDatabase({ duckdb: conn });

        const exported = await cross.toFile({
          sources: createSources(createDatasources()),
          sql: totals,
          format: { type: "csv", header: true },
          // the exporter options are available
          selectColumns: { name: "Name", total: "Total" },
          file,
        });

        expect(exported.rowCount).toBe(2);
        await expect(readFile(file, "utf8")).resolves.toBe(
          "Name,Total\na,15\nb,7\n"
        );
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
      });
    });

    it("exports to a response", async ({ conn }) => {
      await withDirectory(async (directory) => {
        const cross = new CrossDatabase({ duckdb: conn });

        const response = await cross.toResponse({
          sources: createSources(createDatasources()),
          sql: totals,
          format: { type: "csv", header: true },
          filename: "totals.csv",
          directory,
        });

        // the tables are dropped once the export is done
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
        expect(response.headers.get("content-disposition")).toContain(
          "totals.csv"
        );
        await expect(response.text()).resolves.toBe("name,total\na,15\nb,7\n");
      });
    });

    it("throws QueryFailed on a response when a source fails", async ({
      conn,
    }) => {
      await withDirectory(async (directory) => {
        const ds = createDatasources({
          // eslint-disable-next-line require-yield
          orders: async function* orders() {
            throw new Error("mssql is down");
          },
        });
        const cross = new CrossDatabase({ duckdb: conn });

        const error = await cross
          .toResponse({
            sources: createSources(ds),
            sql: totals,
            format: { type: "csv" },
            directory,
          })
          .catch((error_: unknown) => error_);

        expect(error).toBeInstanceOf(QErrors.QueryFailed);
        expect((error as Error).message).toMatch(
          /Can't materialize source 'orders'.*mssql is down/
        );
        // no temporary file was created
        await expect(readdir(directory)).resolves.toStrictEqual([]);
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
      });
    });

    it("throws Aborted on a response when aborted beforehand", async ({
      conn,
    }) => {
      await withDirectory(async (directory) => {
        const cross = new CrossDatabase({ duckdb: conn });
        const reason = new Error("stop");

        const error = await cross
          .toResponse({
            sources: createSources(createDatasources()),
            sql: totals,
            format: { type: "csv" },
            directory,
            signal: AbortSignal.abort(reason),
          })
          .catch((error_: unknown) => error_);

        expect(error).toBeInstanceOf(QErrors.Aborted);
        expect((error as Error).cause).toBe(reason);
        await expect(readdir(directory)).resolves.toStrictEqual([]);
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
      });
    });

    it("fails the response body and removes its file when aborted after the response", async ({
      conn,
    }) => {
      await withDirectory(async (directory) => {
        const cross = new CrossDatabase({ duckdb: conn });
        const controller = new AbortController();
        const reason = new Error("client left");

        const response = await cross.toResponse({
          sources: createSources(createDatasources()),
          sql: totals,
          format: { type: "csv" },
          directory,
          signal: controller.signal,
        });
        await expect(countMaterializedTables(conn)).resolves.toBe(0);

        controller.abort(reason);

        await expect(response.text()).rejects.toBe(reason);
        await vi.waitFor(async () => {
          await expect(readdir(directory)).resolves.toStrictEqual([]);
        });
      });
    });

    it("throws QueryFailed when a source fails, without exporting", async ({
      conn,
    }) => {
      await withDirectory(async (directory) => {
        const file = path.join(directory, "totals.csv");
        const ds = createDatasources({
          // eslint-disable-next-line require-yield
          orders: async function* orders() {
            throw new Error("mssql is down");
          },
        });
        const cross = new CrossDatabase({ duckdb: conn });

        const error = await cross
          .toFile({
            sources: createSources(ds),
            sql: totals,
            format: { type: "csv" },
            file,
          })
          .catch((error_: unknown) => error_);

        expect(error).toBeInstanceOf(QErrors.QueryFailed);
        expect((error as Error).message).toMatch(
          /Can't materialize source 'orders'.*mssql is down/
        );
        expect(existsSync(file)).toBe(false);
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
      });
    });

    it("throws Aborted when aborted", async ({ conn }) => {
      await withDirectory(async (directory) => {
        const file = path.join(directory, "totals.csv");
        const cross = new CrossDatabase({ duckdb: conn });
        const reason = new Error("stop");

        const error = await cross
          .toFile({
            sources: createSources(createDatasources()),
            sql: totals,
            format: { type: "csv" },
            file,
            signal: AbortSignal.abort(reason),
          })
          .catch((error_: unknown) => error_);

        expect(error).toBeInstanceOf(QErrors.Aborted);
        expect((error as Error).cause).toBe(reason);
        expect(existsSync(file)).toBe(false);
        await expect(countMaterializedTables(conn)).resolves.toBe(0);
      });
    });
  });

  describe("cleanup", () => {
    const rowCount = 100_000;
    const bigDatasources = () =>
      createDatasources({
        users: async function* users() {
          for (let id = 0; id < rowCount; id++) {
            yield { id, name: `user-${id}` };
          }
        },
        orders: async function* orders() {
          for (let id = 0; id < rowCount; id++) {
            yield { user_id: id, total: 1 };
          }
        },
      });

    const getTableMemoryBytes = async (conn: DuckDBConnection) => {
      const rows = await new DuckMemory(conn).getAll();
      return rows
        .filter(({ tag }) => tag === "IN_MEMORY_TABLE" || tag === "BASE_TABLE")
        .reduce((total, row) => total + row.memory_usage_bytes, 0n);
    };

    it("releases the memory of the dropped tables", async ({ conn }) => {
      const cross = new CrossDatabase({ duckdb: conn });
      const run = async () => {
        let during = 0n;
        const result = await cross.query({
          sources: createSources(bigDatasources()),
          query: async (context) => {
            during = await getTableMemoryBytes(conn);
            return await joinQuery(context);
          },
        });
        expect(result.error).toBeUndefined();
        return during;
      };
      // warms up the allocators and the lazily created structures
      await run();
      const baseline = await getTableMemoryBytes(conn);

      const during = await run();

      expect(during).toBeGreaterThan(baseline);
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
      await expect(getTableMemoryBytes(conn)).resolves.toBeLessThanOrEqual(
        baseline
      );
    });
  });

  describe("file storage", () => {
    it("materializes in an attached file and detaches on close", async ({
      conn,
    }) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), "cross-db-"));
      try {
        const ds = createDatasources();
        const file = path.join(directory, "scratch.duckdb");
        const cross = new CrossDatabase({
          duckdb: conn,
          storage: { file },
        });
        let database: string | undefined;

        const result = await cross.query({
          sources: createSources(ds),
          query: async (context) => {
            database = context.tables.users.databaseName;
            return await joinQuery(context);
          },
        });

        expect(result.error).toBeUndefined();
        expect(result.data).toHaveLength(2);
        expect(database).toMatch(/^crossdb_[a-z]{8}$/);
        const attached = async () => {
          const reader = await conn.runAndReadAll(
            `SELECT count(*) AS count FROM duckdb_databases() WHERE database_name = '${database}'`
          );
          return reader.getRowObjectsJS()[0]?.count;
        };
        expect(Number(await attached())).toBe(1);

        await cross.close();
        expect(Number(await attached())).toBe(0);
        // close is idempotent
        await cross.close();

        // the file is kept (close only detaches it), without wal nor table:
        // read by another instance, so what is read has really been persisted
        expect(existsSync(`${file}.wal`)).toBe(false);
        const instance = await DuckDBInstance.create(file, {
          access_mode: "READ_ONLY",
        });
        try {
          const fileConn = await instance.connect();
          const reader = await fileConn.runAndReadAll(
            "SELECT count(*) AS count FROM duckdb_tables()"
          );
          expect(Number(reader.getRowObjectsJS()[0]?.count)).toBe(0);
        } finally {
          instance.closeSync();
        }
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  });
});

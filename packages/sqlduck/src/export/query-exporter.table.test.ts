import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { DuckDBConnection } from "@duckdb/node-api";
import { DuckdbDatasource, sql } from "@flowblade/source-duckdb";
import { DuckdbConnectionManager } from "@flowblade/source-duckdb/connection-manager";
import { describe, expect, vi } from "vitest";
import * as z from "zod";

import { createDummyKyselyDb } from "#tests/utils/create-dummy-kysely-db.ts";
import { createDuckTestIsolated } from "#tests/utils/duck-test.ts";

import { CrossQuery } from "../cross-query/cross-query.ts";
import { kyselySource } from "../cross-query/kysely-source.ts";
import { KyselyQueryWithZodSchema } from "../integrations/kysely/kysely-query-with-zod-schema.ts";
import { sqlduckDefaultLogtapeLogger } from "../logger/sqlduck-default-logtape-logger.ts";
import { Table } from "../objects/table.ts";
import { QueryExporter } from "./query-exporter.ts";

const it = createDuckTestIsolated();

const read = async (conn: DuckDBConnection, query: string) => {
  const reader = await conn.runAndReadAll(query);
  return reader.getRowObjectsJson();
};

const countTables = async (conn: DuckDBConnection, name: string) => {
  const [row] = await read(
    conn,
    `SELECT count(*)::INTEGER AS count FROM duckdb_tables() WHERE table_name LIKE '${name}'`
  );
  return row?.count;
};

const userSchema = z.strictObject({ id: z.int32(), name: z.string() });
const users = [
  { id: 1, name: "Ada" },
  { id: 2, name: "Grace" },
];

type UserDb = { user: { id: number; name: string } };
const createKyselySource = (stream: () => AsyncIterable<unknown>) =>
  new KyselyQueryWithZodSchema({
    query: Object.assign(
      createDummyKyselyDb<UserDb>("postgresql")
        .selectFrom("user")
        .select(["id", "name"]),
      { stream }
    ) as never,
    schema: userSchema,
  });

describe("QueryExporter toTable", () => {
  const table = new Table({ name: "exported" });

  it("creates the table with the types of the query", async ({ conn }) => {
    const exporter = new QueryExporter({
      datasource: new DuckdbDatasource({ connection: conn }),
    });
    const exported = await exporter.toTable({
      sql: sql`SELECT ${42}::INTEGER AS id, 1.50::DECIMAL(10, 2) AS price, {'a': [1]} AS tags WHERE ${true}`,
      table,
    });

    expect(exported).toStrictEqual({
      table,
      rowCount: 1,
      timeMs: expect.any(Number),
    });
    await expect(
      read(conn, "SELECT column_name, column_type FROM (DESCRIBE exported)")
    ).resolves.toStrictEqual([
      { column_name: "id", column_type: "INTEGER" },
      { column_name: "price", column_type: "DECIMAL(10,2)" },
      { column_name: "tags", column_type: "STRUCT(a INTEGER[])" },
    ]);
    await expect(
      read(conn, "SELECT id, price FROM exported")
    ).resolves.toStrictEqual([{ id: 42, price: "1.50" }]);
  });

  it("applies mapQuery and selectColumns", async ({ conn }) => {
    const exporter = new QueryExporter({
      datasource: new DuckdbDatasource({ connection: conn }),
    });
    await exporter.toTable({
      sql: sql`SELECT range::INTEGER AS id FROM range(${5})`,
      table,
      mapQuery: (query) =>
        sql`SELECT id, id * ${10} AS tenfold FROM (${query}) WHERE id > ${2} ORDER BY id DESC`,
      selectColumns: { tenfold: "the total", id: "id" },
    });

    await expect(read(conn, "FROM exported")).resolves.toStrictEqual([
      { "the total": 40, id: 4 },
      { "the total": 30, id: 3 },
    ]);
  });

  describe("mode", () => {
    const setup = async (conn: DuckDBConnection) => {
      await conn.run(
        "CREATE TABLE exported (id INTEGER PRIMARY KEY, name VARCHAR DEFAULT 'none')"
      );
      await conn.run("INSERT INTO exported VALUES (1, 'previous')");
      return new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
    };
    const previous = [{ id: 1, name: "previous" }];

    it("create fails when the table exists, by default too", async ({
      conn,
    }) => {
      const exporter = await setup(conn);
      const params = { sql: sql`SELECT 2 AS id`, table };

      await expect(exporter.toTable(params)).rejects.toThrow("already exists");
      await expect(
        exporter.toTable({ ...params, mode: "create" })
      ).rejects.toThrow("already exists");
      await expect(read(conn, "FROM exported")).resolves.toStrictEqual(
        previous
      );
    });

    it("createOrReplace replaces it, also from its own rows", async ({
      conn,
    }) => {
      const exporter = await setup(conn);
      const { rowCount } = await exporter.toTable({
        sql: sql`SELECT id + ${10} AS id FROM exported`,
        table,
        mode: "createOrReplace",
      });

      expect(rowCount).toBe(1);
      await expect(read(conn, "FROM exported")).resolves.toStrictEqual([
        { id: 11 },
      ]);
    });

    it("createOrReplace keeps the previous table when it fails", async ({
      conn,
    }) => {
      const exporter = await setup(conn);

      await expect(
        exporter.toTable({
          sql: sql`SELECT CAST(name AS INTEGER) AS id FROM exported`,
          table,
          mode: "createOrReplace",
        })
      ).rejects.toMatchObject({ code: "QUERY_FAILED" });
      await expect(read(conn, "FROM exported")).resolves.toStrictEqual(
        previous
      );
    });

    it.for(["append", "createIfNotExists"] as const)(
      "%s adds the rows by column name",
      async (mode, { conn }) => {
        const exporter = await setup(conn);
        const named = await exporter.toTable({
          sql: sql`SELECT 'Ada' AS name, 2 AS id`,
          table,
          mode,
        });
        // the default value of a missing column
        const partial = await exporter.toTable({
          sql: sql`SELECT unnest([3, 4]) AS id`,
          table,
          mode,
        });

        expect([named.rowCount, partial.rowCount]).toStrictEqual([1, 2]);
        await expect(
          read(conn, "FROM exported ORDER BY id")
        ).resolves.toStrictEqual([
          ...previous,
          { id: 2, name: "Ada" },
          { id: 3, name: "none" },
          { id: 4, name: "none" },
        ]);

        // nothing is added: an unknown column, then a duplicate key
        await expect(
          exporter.toTable({
            sql: sql`SELECT 5 AS id, 1 AS other`,
            table,
            mode,
          })
        ).rejects.toThrow("other");
        await expect(
          exporter.toTable({
            sql: sql`SELECT unnest([6, 1]) AS id`,
            table,
            mode,
          })
        ).rejects.toThrow("Duplicate key");
        await expect(
          read(conn, "SELECT max(id) AS id FROM exported")
        ).resolves.toStrictEqual([{ id: 4 }]);
      }
    );

    it("append fails without table, createIfNotExists creates it", async ({
      conn,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      // no row to write either
      const query = sql`SELECT range AS id FROM range(${0})`;

      await expect(
        exporter.toTable({ sql: query, table, mode: "append" })
      ).rejects.toThrow("does not exist");

      const { rowCount } = await exporter.toTable({
        sql: query,
        table,
        mode: "createIfNotExists",
      });

      expect(rowCount).toBe(0);
      await expect(countTables(conn, "exported")).resolves.toBe(1);
    });

    it("refuses an unknown one before it opens the source", async ({
      conn,
    }) => {
      const stream = vi.fn<() => AsyncIterable<unknown>>();
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });

      await expect(
        exporter.toTable({
          source: createKyselySource(stream),
          table,
          mode: "replace" as never,
        })
      ).rejects.toThrow(
        new RangeError(
          "mode must be one of create, createOrReplace, createIfNotExists, append, got 'replace'"
        )
      );
      expect(stream).not.toHaveBeenCalled();
    });
  });

  it("writes to an attached file, with quoted names", async ({ conn }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sqlduck-table-"));
    const file = path.join(directory, "reporting.duckdb");
    try {
      await conn.run(`ATTACH '${file}' AS "my-db"`);
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      await exporter.toTable({
        // read from a database, written in the other one
        source: createKyselySource(async function* stream() {
          yield* users;
        }),
        table: new Table({
          name: "the users",
          schema: "main",
          database: "my-db",
          quoted: true,
        }),
      });
      await conn.run('DETACH "my-db"');
      await conn.run(`ATTACH '${file}' AS reopened (READ_ONLY)`);

      await expect(
        read(conn, 'FROM reopened."the users" ORDER BY id')
      ).resolves.toStrictEqual(users);

      await conn.run("DETACH reopened");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  describe("kysely source", () => {
    it("writes its rows, then drops its temporary table", async ({ conn }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const { rowCount } = await exporter.toTable({
        source: createKyselySource(async function* stream() {
          yield* users;
        }),
        table,
        selectColumns: { name: "user_name" },
      });

      expect(rowCount).toBe(2);
      await expect(
        read(conn, "FROM exported ORDER BY user_name")
      ).resolves.toStrictEqual([{ user_name: "Ada" }, { user_name: "Grace" }]);
      await expect(countTables(conn, "%")).resolves.toBe(1);
    });

    it("writes nothing when the source fails", async ({ conn }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });

      await expect(
        exporter.toTable({
          source: createKyselySource(async function* stream() {
            yield users[0];
            throw new Error("source failed");
          }),
          table,
          mode: "createOrReplace",
        })
      ).rejects.toThrow("source failed");
      await expect(countTables(conn, "%")).resolves.toBe(0);
    });
  });

  it("writes a cross query, with a single connection of a manager", async ({
    conn,
  }) => {
    const manager = new DuckdbConnectionManager({
      instance: conn.instance,
      maxConnections: 1,
      // a deadlock fails the test
      acquireTimeoutMs: 3000,
    });
    const datasource = new DuckdbDatasource({ connection: manager });
    const cross = new CrossQuery({ duckdb: datasource });
    const source = kyselySource(
      {
        queryBuilder: createDummyKyselyDb<UserDb>("postgresql"),
        stream: async function* stream() {
          yield* users;
        },
      } as never,
      {
        query: (qb: ReturnType<typeof createDummyKyselyDb<UserDb>>) =>
          qb.selectFrom("user").select(["id", "name"]),
        schema: userSchema,
      }
    );
    const statement = cross.queryBuilder
      .with({ users: source })
      .sql(({ ref }) => sql`SELECT name, id * 2 AS double FROM ${ref.users}`);
    const exporter = new QueryExporter({ datasource });
    const exported = await Promise.all(
      ["one", "two", "three"].map(
        async (name) =>
          await exporter.toTable({ source: statement, table: new Table(name) })
      )
    );

    expect(exported.map(({ rowCount }) => rowCount)).toStrictEqual([2, 2, 2]);
    await expect(
      read(conn, "FROM three ORDER BY double")
    ).resolves.toStrictEqual([
      { name: "Ada", double: 2 },
      { name: "Grace", double: 4 },
    ]);
    // the ones of the sources are dropped
    await expect(countTables(conn, "%")).resolves.toBe(3);
    expect(manager.getStats()).toMatchObject({ active: 0, waiting: 0 });

    await cross.close();
    await manager.close();
  });

  describe("transaction", () => {
    it("is part of the one of the caller", async ({ conn }) => {
      const datasource = new DuckdbDatasource({ connection: conn });
      const params = { sql: sql`SELECT 1 AS id`, table };
      for (const getDatasource of [
        (tx: DuckdbDatasource) => tx,
        // the datasource of the exporter, in the callback
        () => datasource,
      ]) {
        const run = async (isKept: boolean) =>
          // oxlint-disable-next-line no-await-in-loop -- one after the other
          await datasource.transaction(async (tx) => {
            const exporter = new QueryExporter({
              datasource: getDatasource(tx as unknown as DuckdbDatasource),
            });
            await exporter.toTable(params);
            await exporter.toTable({ ...params, mode: "append" });
            if (!isKept) {
              tx.rollback();
            }
          });
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await run(false);

        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await expect(countTables(conn, "exported")).resolves.toBe(0);

        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await run(true);

        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await expect(read(conn, "FROM exported")).resolves.toHaveLength(2);

        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await conn.run("DROP TABLE exported");
      }
    });

    it("never writes the rows of an aborted export", async ({ conn }) => {
      const manager = new DuckdbConnectionManager({ instance: conn.instance });
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: manager }),
      });
      await conn.run("CREATE TABLE exported (id INTEGER)");
      let written = 0;
      let abortedCount = 0;
      for (let i = 0; i < 300; i++) {
        const controller = new AbortController();
        const timer = setTimeout(() => {
          controller.abort(new Error("gone"));
        }, i % 3);
        try {
          // oxlint-disable-next-line no-await-in-loop -- one after the other
          const { rowCount } = await exporter.toTable({
            sql: sql`SELECT range::INTEGER AS id FROM range(${10_000})`,
            table,
            mode: "append",
            signal: controller.signal,
          });
          written += rowCount;
        } catch {
          abortedCount++;
        } finally {
          clearTimeout(timer);
        }
      }

      expect(abortedCount).toBeGreaterThan(0);
      await expect(
        read(conn, "SELECT count(*)::INTEGER AS count FROM exported")
      ).resolves.toStrictEqual([{ count: written }]);

      await manager.close();
    });

    it("cancels a long export after its timeout", async ({ conn }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });

      await expect(
        exporter.toTable({
          sql: sql`SELECT count(*) AS total FROM range(${50_000_000_000n}::BIGINT)`,
          table,
          timeout: 50,
        })
      ).rejects.toMatchObject({
        code: "ABORTED",
        cause: { name: "TimeoutError" },
      });
      await expect(countTables(conn, "exported")).resolves.toBe(0);
    });

    it.for([false, true])(
      "reports two exports replacing the same table (retry: %s)",
      async (retry, { conn }) => {
        const manager = new DuckdbConnectionManager({
          instance: conn.instance,
          maxConnections: 2,
        });
        const exporter = new QueryExporter({
          datasource: new DuckdbDatasource({
            connection: manager,
            defaultOptions: { transaction: { retry } },
          }),
        });
        // holds the table in a transaction, until the export has failed once
        const other = await conn.instance.connect();
        await other.run("BEGIN");
        await other.run("CREATE TABLE exported AS SELECT 1 AS id");
        const exporting = exporter.toTable({
          sql: sql`SELECT 2 AS id`,
          table,
          mode: "createOrReplace",
        });
        if (retry) {
          setTimeout(() => {
            void other.run("ROLLBACK");
          }, 20);

          await expect(exporting).resolves.toMatchObject({ rowCount: 1 });
        } else {
          await expect(exporting).rejects.toMatchObject({
            code: "TRANSACTION_CONFLICT",
          });

          await other.run("ROLLBACK");
        }
        other.closeSync();
        await manager.close();
      }
    );
  });

  it("logs the exports, without the values of the parameters", async ({
    conn,
  }) => {
    const logger = sqlduckDefaultLogtapeLogger.getChild("test");
    const info = vi.spyOn(logger, "info").mockReturnValue();
    const error = vi.spyOn(logger, "error").mockReturnValue();
    const exporter = new QueryExporter({
      datasource: new DuckdbDatasource({ connection: conn }),
      logger,
    });
    const params = { sql: sql`SELECT ${"secret"} AS name`, table };
    await exporter.toTable(params);

    await expect(exporter.toTable(params)).rejects.toThrow("already exists");
    expect(info).toHaveBeenCalledExactlyOnceWith(
      "Exported query to table '{table}' ({rowCount} rows) in {timeMs}ms",
      {
        table: "exported",
        mode: "create",
        rowCount: 1,
        queryTimeMs: expect.any(Number),
        timeMs: expect.any(Number),
      }
    );
    expect(error).toHaveBeenCalledExactlyOnceWith(
      "Failed to export query to table '{table}' after {timeMs}ms - {errorMessage}",
      {
        table: "exported",
        sql: "SELECT $1 AS name",
        timeMs: expect.any(Number),
        errorMessage: expect.stringContaining("already exists"),
      }
    );
  });
});

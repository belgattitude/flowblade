import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { gunzipSync } from "node:zlib";

import type { DuckDBConnection } from "@duckdb/node-api";
import { DuckdbDatasource, sql } from "@flowblade/source-duckdb";
import { DuckdbConnectionManager } from "@flowblade/source-duckdb/connection-manager";
import { describe, expect, vi } from "vitest";
import * as z from "zod";

import { createDummyKyselyDb } from "#tests/utils/create-dummy-kysely-db.ts";
import { createDuckTest } from "#tests/utils/duck-test.ts";

import { CrossQuery } from "../cross-query/cross-query.ts";
import { KyselyQueryWithZodSchema } from "../integrations/kysely/kysely-query-with-zod-schema.ts";
import { NativeChunkAppenderStrategy } from "../loader/strategies/native-chunk-appender/native-chunk-appender-strategy.ts";
import { sqlduckDefaultLogtapeLogger } from "../logger/sqlduck-default-logtape-logger.ts";
import { EXPORTABLE_QUERY, isExportableQuery } from "./exportable-query.ts";
import { QueryExporter } from "./query-exporter.ts";

const it = createDuckTest({ threads: 1 }).extend<{ directory: string }>({
  // oxlint-disable-next-line no-empty-pattern
  directory: async ({}, use) => {
    const directory = await mkdtemp(
      path.join(os.tmpdir(), "sqlduck-export-test-")
    );
    await use(directory);
    await rm(directory, { recursive: true, force: true });
  },
});

describe("QueryExporter", () => {
  describe("toFile", () => {
    it("exports a parameterized query as CSV to the given file", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const file = path.join(directory, "answers.csv");
      const exported = await exporter.toFile({
        sql: sql`SELECT ${42}::INTEGER AS answer, ${"hello"} AS greeting`,
        format: { type: "csv", header: true, delimiter: ";" },
        file,
      });

      expect(exported).toStrictEqual({
        path: file,
        filename: "answers.csv",
        contentType: "text/csv; charset=utf-8",
        sizeBytes: 25,
        rowCount: 1,
        timeMs: expect.any(Number),
      });
      await expect(readFile(file, "utf8")).resolves.toBe(
        "answer;greeting\n42;hello\n"
      );
      // No partial file left next to the destination
      await expect(readdir(directory)).resolves.toStrictEqual(["answers.csv"]);
    });

    it("exports a query with quoted identifiers", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const column = sql.identifier("the answer");
      const exported = await exporter.toFile({
        sql: sql`SELECT ${column} FROM (SELECT ${42}::INTEGER AS ${column}) WHERE ${column} > ${1}`,
        format: { type: "csv", header: true },
        file: path.join(directory, "identifiers.csv"),
      });

      await expect(readFile(exported.path, "utf8")).resolves.toBe(
        "the answer\n42\n"
      );
    });

    it("exports Parquet that DuckDB can read back", async ({
      conn,
      directory,
    }) => {
      const datasource = new DuckdbDatasource({ connection: conn });
      const exporter = new QueryExporter({ datasource });
      const exported = await exporter.toFile({
        sql: sql`SELECT ${42}::INTEGER AS answer`,
        format: { type: "parquet", compression: "zstd", rowGroupSize: 2048 },
        file: path.join(directory, "answers.parquet"),
      });

      const { data } = await datasource.queryOrThrow(
        sql`SELECT answer FROM read_parquet(${exported.path})`
      );

      expect(data).toStrictEqual([{ answer: 42 }]);
      expect(exported.contentType).toBe("application/vnd.apache.parquet");
    });

    it("reports the compression of a compressed CSV", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const exported = await exporter.toFile({
        sql: sql`SELECT 1 AS one`,
        format: { type: "csv", header: true, compression: "gzip" },
        file: path.join(directory, "one.csv.gz"),
      });

      expect(exported.contentEncoding).toBe("gzip");
      expect(gunzipSync(await readFile(exported.path)).toString()).toBe(
        "one\n1\n"
      );
    });

    it("replaces an existing file", async ({ conn, directory }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const file = path.join(directory, "one.csv");
      await writeFile(file, "previous");
      await exporter.toFile({
        sql: sql`SELECT 1 AS one`,
        format: { type: "csv", header: true },
        file,
      });

      await expect(readFile(file, "utf8")).resolves.toBe("one\n1\n");
    });

    it("keeps an existing file and leaves no partial file when the export fails", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const file = path.join(directory, "one.csv");
      await writeFile(file, "previous");

      await expect(
        exporter.toFile({
          sql: sql`SELECT * FROM missing_export_table`,
          format: { type: "csv" },
          file,
        })
      ).rejects.toThrow("missing_export_table");
      await expect(readFile(file, "utf8")).resolves.toBe("previous");
      await expect(readdir(directory)).resolves.toStrictEqual(["one.csv"]);
    });

    it("rewrites the query with mapQuery, keeping its parameters", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const { path: file } = await exporter.toFile({
        sql: sql`SELECT * FROM (VALUES (1, ${"b"}), (2, ${"a"})) AS t(id, name)`,
        format: { type: "csv", header: true },
        file: path.join(directory, "mapped.csv"),
        mapQuery: (query) =>
          sql`SELECT *, upper(name) AS name_uc FROM (${query}) WHERE id >= ${1} ORDER BY id DESC`,
      });

      await expect(readFile(file, "utf8")).resolves.toBe(
        "id,name,name_uc\n2,a,A\n1,b,B\n"
      );
    });

    it("picks, reorders and renames columns with selectColumns", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const { path: file } = await exporter.toFile({
        sql: sql`SELECT ${1}::INTEGER AS id, ${"a"} AS name, 'x' AS ignored`,
        format: { type: "csv", header: true },
        file: path.join(directory, "selected.csv"),
        selectColumns: { name: 'The "Name"', id: "User ID" },
      });

      await expect(readFile(file, "utf8")).resolves.toBe(
        '"The ""Name""",User ID\na,1\n'
      );
    });

    it("applies selectColumns on the columns produced by mapQuery", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const { path: file } = await exporter.toFile({
        sql: sql`SELECT ${"a"} AS name`,
        format: { type: "csv", header: true },
        file: path.join(directory, "both.csv"),
        mapQuery: (query) => sql`SELECT upper(name) AS name_uc FROM (${query})`,
        selectColumns: { name_uc: "Name" },
      });

      await expect(readFile(file, "utf8")).resolves.toBe("Name\nA\n");
    });

    it("rejects an empty selectColumns without creating files", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });

      await expect(
        exporter.toFile({
          sql: sql`SELECT 1`,
          format: { type: "csv" },
          file: path.join(directory, "empty.csv"),
          selectColumns: {},
        })
      ).rejects.toThrow("selectColumns must contain at least one column");
      await expect(readdir(directory)).resolves.toStrictEqual([]);
    });

    it("rejects invalid format options and an empty file", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });

      await expect(
        exporter.toFile({
          sql: sql`SELECT 1`,
          format: { type: "parquet", rowGroupSize: 0 },
          file: path.join(directory, "invalid.parquet"),
        })
      ).rejects.toThrow("rowGroupSize must be a positive safe integer");
      await expect(
        exporter.toFile({
          sql: sql`SELECT 1`,
          format: { type: "csv" },
          file: " ",
        })
      ).rejects.toThrow("file must be a non-empty path");
    });

    it(
      "exports an Excel workbook",
      { tags: ["network"], timeout: 30_000 },
      async ({ conn, directory }) => {
        const exporter = new QueryExporter({
          datasource: new DuckdbDatasource({ connection: conn }),
        });
        const exported = await exporter.toFile({
          sql: sql`SELECT ${42}::INTEGER AS answer`,
          format: { type: "excel", header: true, sheet: "Answers" },
          file: path.join(directory, "answers.xlsx"),
        });

        const content = await readFile(exported.path);

        expect(content.subarray(0, 2).toString()).toBe("PK");
      }
    );
  });

  describe("kysely source", () => {
    type DB = { user: { id: number; name: string } };
    const db = createDummyKyselyDb<DB>("postgresql");

    // The dummy driver returns no rows: the stream is replaced by fake rows
    const createSource = (
      streamRows: () => AsyncGenerator<{ id: number; name: string }>
    ) => {
      const source = new KyselyQueryWithZodSchema({
        query: db.selectFrom("user").select(["id", "name"]),
        schema: z.strictObject({ id: z.int32(), name: z.string() }),
      });
      const query = source.getQuery();
      source.getQuery = (() => {
        return {
          stream: streamRows,
          compile: () => query.compile(),
        };
      }) as unknown as typeof source.getQuery;
      return source;
    };

    const users = async function* users() {
      yield { id: 2, name: "b" };
      yield { id: 1, name: "a" };
    };

    const countMaterializedTables = async (
      conn: DuckDBConnection
    ): Promise<number> => {
      const reader = await conn.runAndReadAll(
        "SELECT count(*) AS count FROM duckdb_tables() WHERE table_name LIKE '\\_materialized%' ESCAPE '\\'"
      );
      return Number(reader.getRowObjectsJS()[0]?.count);
    };

    it("exports a kysely query with the given load strategy", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const strategy = new NativeChunkAppenderStrategy({ chunkSize: 512 });
      const open = vi.spyOn(strategy, "open");
      const exported = await exporter.toFile({
        source: createSource(users),
        materialization: { strategy },
        format: { type: "csv", header: true },
        file: path.join(directory, "users.csv"),
      });

      expect(exported.rowCount).toBe(2);
      expect(open).toHaveBeenCalledOnce();
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("exports a kysely query to a file and drops its temporary table", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const exported = await exporter.toFile({
        source: createSource(users),
        format: { type: "csv", header: true },
        file: path.join(directory, "users.csv"),
      });

      expect(exported.rowCount).toBe(2);
      await expect(readFile(exported.path, "utf8")).resolves.toBe(
        "id,name\n2,b\n1,a\n"
      );
      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("applies mapQuery and selectColumns on the materialized rows", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const exported = await exporter.toFile({
        source: createSource(users),
        format: { type: "csv", header: true },
        file: path.join(directory, "users.csv"),
        mapQuery: (query) =>
          sql`SELECT *, upper(name) AS name_uc FROM (${query}) WHERE id >= ${1} ORDER BY id`,
        selectColumns: { name_uc: "Name", id: "User ID" },
      });

      await expect(readFile(exported.path, "utf8")).resolves.toBe(
        "Name,User ID\nA,1\nB,2\n"
      );
    });

    it("streams a kysely query as a response after dropping its temporary table", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const response = await exporter.toResponse({
        source: createSource(users),
        format: { type: "csv", header: true },
        directory,
      });

      await expect(countMaterializedTables(conn)).resolves.toBe(0);
      await expect(response.text()).resolves.toBe("id,name\n2,b\n1,a\n");
    });

    it("creates the temporary table in the given schema", async ({
      conn,
      directory,
    }) => {
      await conn.run("CREATE SCHEMA staging");
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      let materializedQuery = "";
      await exporter.toFile({
        source: createSource(users),
        materialization: { schema: "staging" },
        format: { type: "csv" },
        file: path.join(directory, "users.csv"),
        mapQuery: (query) => {
          materializedQuery = query.text;
          return query;
        },
      });

      expect(materializedQuery).toMatch(
        /^SELECT \* FROM "?staging"?\."?_materialized_\w+"?$/
      );
    });

    it("drops the temporary table and leaves no file when the source fails midway", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });

      await expect(
        exporter.toFile({
          // oxlint-disable-next-line require-yield
          source: createSource(async function* failing() {
            yield { id: 1, name: "a" };
            throw new Error("stream boom");
          }),
          format: { type: "csv" },
          file: path.join(directory, "users.csv"),
        })
      ).rejects.toThrow(/Can't materialize kysely source .* stream boom/);

      await expect(countMaterializedTables(conn)).resolves.toBe(0);
      await expect(readdir(directory)).resolves.toStrictEqual([]);
    });

    it("drops the temporary table when the export query fails", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });

      await expect(
        exporter.toFile({
          source: createSource(users),
          format: { type: "csv" },
          file: path.join(directory, "users.csv"),
          mapQuery: (query) => sql`SELECT missing_column FROM (${query})`,
        })
      ).rejects.toThrow("missing_column");

      await expect(countMaterializedTables(conn)).resolves.toBe(0);
    });

    it("rejects an invalid materialization target", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });

      await expect(
        exporter.toFile({
          source: createSource(users),
          materialization: { schema: "x; DROP TABLE users" },
          format: { type: "csv" },
          file: path.join(directory, "users.csv"),
        })
      ).rejects.toThrow("Invalid schema name 'x; DROP TABLE users'");
      await expect(
        exporter.toFile({
          source: createSource(users),
          materialization: { schema: "order" },
          format: { type: "csv" },
          file: path.join(directory, "users.csv"),
        })
      ).rejects.toThrow(
        "Invalid schema name 'order', it's a reserved keyword of DuckDB"
      );
    });
  });

  describe("exportable query source", () => {
    const createExportable = (
      open: (params: { signal?: AbortSignal | undefined }) => Promise<{
        sql: ReturnType<typeof sql>;
        release: () => Promise<void>;
      }>
    ) => {
      return { [EXPORTABLE_QUERY]: { open } };
    };

    it("exports what the source opens, then releases it", async ({
      conn,
      directory,
    }) => {
      const release = vi.fn<() => Promise<void>>(() => Promise.resolve());
      const open = vi.fn<
        (params: { signal?: AbortSignal | undefined }) => Promise<{
          sql: ReturnType<typeof sql>;
          release: () => Promise<void>;
        }>
      >(() =>
        Promise.resolve({ sql: sql`SELECT ${7}::INTEGER AS id`, release })
      );
      const file = path.join(directory, "source.csv");
      const { signal } = new AbortController();

      await new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      }).toFile({
        source: createExportable(open),
        format: { type: "csv", header: true },
        file,
        signal,
      });

      expect(open).toHaveBeenCalledExactlyOnceWith({ signal });
      expect(release).toHaveBeenCalledOnce();
      await expect(readFile(file, "utf8")).resolves.toBe("id\n7\n");
    });

    it("releases the source when the export fails", async ({
      conn,
      directory,
    }) => {
      const release = vi.fn<() => Promise<void>>(() => Promise.resolve());
      const file = path.join(directory, "source.csv");

      await expect(
        new QueryExporter({
          datasource: new DuckdbDatasource({ connection: conn }),
        }).toFile({
          source: createExportable(() =>
            Promise.resolve({ sql: sql`SELECT * FROM missing_table`, release })
          ),
          format: { type: "csv" },
          file,
        })
      ).rejects.toThrow(/missing_table/);

      expect(release).toHaveBeenCalledOnce();
    });

    it("rethrows what open throws and writes no file", async ({
      conn,
      directory,
    }) => {
      const file = path.join(directory, "source.csv");

      await expect(
        new QueryExporter({
          datasource: new DuckdbDatasource({ connection: conn }),
        }).toFile({
          source: createExportable(() =>
            Promise.reject(new Error("can't open"))
          ),
          format: { type: "csv" },
          file,
        })
      ).rejects.toThrow("can't open");

      await expect(readdir(directory)).resolves.toStrictEqual([]);
    });

    it("recognizes exportable queries", () => {
      expect(
        isExportableQuery(
          createExportable(() => Promise.reject(new Error("x")))
        )
      ).toBe(true);
      expect(isExportableQuery({ open: () => undefined })).toBe(false);
      expect(isExportableQuery(null)).toBe(false);
      expect(isExportableQuery({ [EXPORTABLE_QUERY]: {} })).toBe(false);
    });
  });

  describe("timeout", () => {
    const timeoutError = {
      code: "ABORTED",
      cause: expect.objectContaining({ name: "TimeoutError" }),
    };
    /** A statement whose source gives a row, then waits to be aborted. */
    const createStalledStatement = (conn: DuckDBConnection) => {
      const stream = vi.fn<
        (
          query: unknown,
          options: { signal: AbortSignal; timeout?: number }
        ) => AsyncGenerator
      >(async function* rows(_query, { signal }) {
        yield { id: 1 };
        await setTimeout(60_000, undefined, { signal });
      });
      const cross = new CrossQuery({ duckdb: conn });
      const statement = cross.queryBuilder
        .with({
          users: {
            datasource: { stream } as never,
            source: new KyselyQueryWithZodSchema({
              query: createDummyKyselyDb<{ user: { id: number } }>("postgresql")
                .selectFrom("user")
                .select("id"),
              schema: z.strictObject({ id: z.int32() }),
            }),
          },
        })
        .sql(({ ref }) => sql<{ id: number }>`SELECT id FROM ${ref.users}`);
      return { statement, stream };
    };

    it("cancels the query of toFile and removes the partial file", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });

      await expect(
        exporter.toFile({
          sql: sql`SELECT count(*) AS n FROM range(100000000000)`,
          format: { type: "csv" },
          file: path.join(directory, "slow.csv"),
          timeout: 50,
        })
      ).rejects.toMatchObject(timeoutError);
      await expect(readdir(directory)).resolves.toStrictEqual([]);
    });

    it("cancels a slow source, drops its tables and replaces its default timeout", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const { statement, stream } = createStalledStatement(conn);

      await expect(
        exporter.toFile({
          source: statement,
          format: { type: "csv" },
          file: path.join(directory, "slow.csv"),
          timeout: 200,
        })
      ).rejects.toMatchObject(timeoutError);

      const [, options] = stream.mock.calls[0] ?? [];

      expect(options?.signal.aborted).toBe(true);
      expect(options?.timeout).toBe(Infinity);

      const tables = await conn.runAndReadAll("SELECT * FROM duckdb_tables()");

      expect(tables.currentRowCount).toBe(0);
      await expect(readdir(directory)).resolves.toStrictEqual([]);
    });

    it("doesn't wait for a transaction to drop the table of a kysely source", async ({
      conn,
      directory,
    }) => {
      const datasource = new DuckdbDatasource({ connection: conn });
      const warn = vi.spyOn(sqlduckDefaultLogtapeLogger, "warn");
      const exporter = new QueryExporter({ datasource });
      const begun = Promise.withResolvers<undefined>();
      const gate = Promise.withResolvers<undefined>();
      const transaction = datasource.transaction(async () => {
        begun.resolve(undefined);
        await gate.promise;
      });
      await begun.promise;

      const outcome = await Promise.race([
        exporter
          .toFile({
            source: new KyselyQueryWithZodSchema({
              query: createDummyKyselyDb<{ user: { id: number } }>("postgresql")
                .selectFrom("user")
                .select("id"),
              schema: z.strictObject({ id: z.int32() }),
            }),
            format: { type: "csv" },
            file: path.join(directory, "slow.csv"),
            timeout: 20,
          })
          .catch((error: unknown) => error),
        setTimeout(4000, "waiting"),
      ]);

      expect(warn).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining("isn't dropped yet"),
        { table: expect.any(String) }
      );

      warn.mockRestore();
      gate.resolve(undefined);
      await transaction;

      expect(outcome).toMatchObject({
        cause: expect.objectContaining({ name: "TimeoutError" }),
      });
      await expect(readdir(directory)).resolves.toStrictEqual([]);
    });

    it("cancels a slow source of toObjectStorage", async ({ conn }) => {
      const datasource = new DuckdbDatasource({ connection: conn });
      const exporter = new QueryExporter({ datasource });
      const { queryOrThrow } = datasource;
      // the extension would be downloaded
      vi.spyOn(datasource, "queryOrThrow").mockImplementation(
        async (query, options) =>
          options?.name === "sqlduck.export.extension"
            ? ({ data: [] } as never)
            : await queryOrThrow(query, options)
      );

      await expect(
        exporter.toObjectStorage({
          source: createStalledStatement(conn).statement,
          format: { type: "csv" },
          url: "s3://bucket/slow.csv",
          timeout: 200,
        })
      ).rejects.toMatchObject(timeoutError);
    });
  });

  describe("toObjectStorage", () => {
    it("rejects local paths and unsupported urls before running a query", async ({
      conn,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      for (const url of [
        "/tmp/users.csv",
        "https://example.com/a.csv",
        "az://",
      ]) {
        await expect(
          exporter.toObjectStorage({
            sql: sql`SELECT * FROM missing_export_table`,
            format: { type: "csv" },
            url,
          })
        ).rejects.toThrow("url must be an object storage url (az://");
      }
    });
  });

  describe("toResponse", () => {
    const expectEmptyDirectory = async (directory: string): Promise<void> => {
      await vi.waitFor(async () => {
        await expect(readdir(directory)).resolves.toStrictEqual([]);
      });
    };

    it("returns a download response and removes its temporary file once read", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const response = await exporter.toResponse({
        sql: sql`SELECT ${42}::INTEGER AS answer, ${"hello"} AS greeting`,
        format: { type: "csv", header: true },
        directory,
      });

      expect(response.status).toBe(200);
      expect(Object.fromEntries(response.headers)).toStrictEqual({
        "content-type": "text/csv; charset=utf-8",
        "content-length": "25",
        "content-disposition": `attachment; filename="export.csv"; filename*=UTF-8''export.csv`,
      });
      await expect(readdir(directory)).resolves.toHaveLength(1);

      await expect(response.text()).resolves.toBe(
        "answer,greeting\n42,hello\n"
      );

      await expectEmptyDirectory(directory);
    });

    it("removes its temporary file when the body is cancelled", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const response = await exporter.toResponse({
        sql: sql`SELECT range AS id FROM range(100000)`,
        format: { type: "csv" },
        directory,
      });

      await response.body?.cancel();
      await expectEmptyDirectory(directory);
    });

    it("stops streaming and removes its temporary file when the signal aborts", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const controller = new AbortController();
      const response = await exporter.toResponse({
        sql: sql`SELECT range AS id FROM range(100000)`,
        format: { type: "csv" },
        directory,
        signal: controller.signal,
      });

      controller.abort();

      await expect(response.text()).rejects.toThrow(/abort/i);

      await expectEmptyDirectory(directory);
    });

    it("removes the temporary file of an unread response when the signal aborts", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const controller = new AbortController();
      await exporter.toResponse({
        sql: sql`SELECT 1 AS one`,
        format: { type: "csv" },
        directory,
        signal: controller.signal,
      });

      controller.abort();
      await expectEmptyDirectory(directory);
    });

    it("fails an unread response after idleTimeoutMs and removes its temporary file", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const response = await exporter.toResponse({
        sql: sql`SELECT 1 AS one`,
        format: { type: "csv" },
        directory,
        idleTimeoutMs: 20,
      });

      await expectEmptyDirectory(directory);

      await expect(response.text()).rejects.toThrow(
        "Export response left unread for 20ms"
      );
    });

    it("fails a response stalled between two reads after idleTimeoutMs", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const response = await exporter.toResponse({
        sql: sql`SELECT range AS id FROM range(100000)`,
        format: { type: "csv" },
        directory,
        idleTimeoutMs: 20,
      });
      const reader = response.body?.getReader();
      const first = await reader?.read();

      expect(first?.value?.byteLength).toBe(64 * 1024);

      await expectEmptyDirectory(directory);

      await expect(reader?.read()).rejects.toThrow(
        "Export response left unread for 20ms"
      );
    });

    it("fails a response read too slowly after maxStreamTimeMs", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const response = await exporter.toResponse({
        sql: sql`SELECT range AS id FROM range(1000000)`,
        format: { type: "csv" },
        directory,
        maxStreamTimeMs: 100,
      });
      const reader = response.body?.getReader();
      const readSlowly = async () => {
        // never idle for long, but it would take seconds
        for (;;) {
          const chunk = await reader?.read();
          if (chunk?.done !== false) {
            return;
          }
          await setTimeout(20);
        }
      };

      await expect(readSlowly()).rejects.toThrow(
        "Export response not fully read within 100ms"
      );

      await expectEmptyDirectory(directory);
    });

    it("cancels the query after the timeout, not the reading of the response", async ({
      conn,
      directory,
    }) => {
      // the default of the datasource doesn't apply on top of the timeout
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({
          connection: conn,
          defaultOptions: { query: { timeout: 1 } },
        }),
      });
      const params = { format: { type: "csv" }, directory } as const;

      await expect(
        exporter.toResponse({
          ...params,
          sql: sql`SELECT count(*) AS n FROM range(100000000000)`,
          timeout: 50,
          signal: new AbortController().signal,
        })
      ).rejects.toMatchObject({
        code: "ABORTED",
        cause: expect.objectContaining({ name: "TimeoutError" }),
      });
      await expect(readdir(directory)).resolves.toStrictEqual([]);

      const response = await exporter.toResponse({
        ...params,
        sql: sql`SELECT range AS id FROM range(1000)`,
        timeout: 1000,
      });
      await setTimeout(1100);

      await expect(response.text()).resolves.toMatch(/999/);
    });

    it("rejects an invalid timeout or maxStreamTimeMs", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const params = {
        sql: sql`SELECT 1`,
        format: { type: "csv" },
        directory,
      } as const;

      await expect(
        exporter.toResponse({ ...params, maxStreamTimeMs: 0 })
      ).rejects.toThrow("maxStreamTimeMs must be a positive number");
      await expect(
        exporter.toResponse({ ...params, timeout: -1 })
      ).rejects.toThrow("Invalid timeout '-1'");
      await expect(readdir(directory)).resolves.toStrictEqual([]);
    });

    it("uses the default timeouts, of the constructor when set", async ({
      conn,
      directory,
    }) => {
      const datasource = new DuckdbDatasource({ connection: conn });
      const params = {
        sql: sql`SELECT 1 AS one`,
        format: { type: "csv" },
        directory,
      } as const;
      const getDelays = async (
        exporter: QueryExporter,
        options?: { idleTimeoutMs?: number; maxStreamTimeMs?: number }
      ) => {
        const spy = vi.spyOn(globalThis, "setTimeout");
        const response = await exporter.toResponse({ ...params, ...options });
        const delays = spy.mock.calls.map(([, delay]) => delay);
        spy.mockRestore();
        await response.body?.cancel();
        // idle, then max
        return delays.slice(-2);
      };
      const byDefault = new QueryExporter({ datasource });
      const configured = new QueryExporter({
        datasource,
        defaultOptions: {
          toResponse: { idleTimeoutMs: 5000, maxStreamTimeMs: 10_000 },
        },
      });

      await expect(getDelays(byDefault)).resolves.toStrictEqual([
        60_000,
        30 * 60_000,
      ]);
      await expect(getDelays(configured)).resolves.toStrictEqual([
        5000, 10_000,
      ]);
      // the call wins, the other default is kept
      await expect(
        getDelays(configured, { idleTimeoutMs: 7000 })
      ).resolves.toStrictEqual([7000, 10_000]);
    });

    it("writes the temporary file in the directory of the constructor, unless the call has one", async ({
      conn,
      directory,
    }) => {
      const defaultDirectory = path.join(directory, "default");
      const callDirectory = path.join(directory, "call");
      await Promise.all([mkdir(defaultDirectory), mkdir(callDirectory)]);
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
        defaultOptions: { toResponse: { directory: defaultDirectory } },
      });
      const params = {
        sql: sql`SELECT 1 AS one`,
        format: { type: "csv" },
      } as const;

      const byDefault = await exporter.toResponse(params);

      await expect(readdir(defaultDirectory)).resolves.toHaveLength(1);

      const byCall = await exporter.toResponse({
        ...params,
        directory: callDirectory,
      });

      await expect(readdir(defaultDirectory)).resolves.toHaveLength(1);
      await expect(readdir(callDirectory)).resolves.toHaveLength(1);

      await Promise.all([byDefault.text(), byCall.body?.cancel()]);
      await expectEmptyDirectory(defaultDirectory);
      await expectEmptyDirectory(callDirectory);
    });

    it("doesn't hold the connection while the response is read", async ({
      conn,
      directory,
    }) => {
      const datasource = new DuckdbDatasource({ connection: conn });
      const exporter = new QueryExporter({
        datasource,
        defaultOptions: { toResponse: { directory } },
      });
      // larger than a chunk: it can't be sent at once
      const response = await exporter.toResponse({
        sql: sql`SELECT range AS id FROM range(100000)`,
        format: { type: "csv", header: false },
      });
      const other = await datasource.query(sql`SELECT 1 AS unread`);
      const reader = response.body?.getReader();
      await reader?.read();
      // a transaction needs the connection for itself
      const transaction = await datasource.transaction(
        async (tx) => await tx.queryOrThrow(sql`SELECT 2 AS partly_read`)
      );

      expect(other.error).toBeUndefined();
      expect(transaction.error).toBeUndefined();
      await expect(readdir(directory)).resolves.toHaveLength(1);

      await reader?.cancel();
      await expectEmptyDirectory(directory);
    });

    it("gives the connection back to its manager while the response is read", async ({
      conn,
      directory,
    }) => {
      const manager = new DuckdbConnectionManager({
        instance: conn.instance,
        maxConnections: 1,
        acquireTimeoutMs: 500,
      });
      const datasource = new DuckdbDatasource({ connection: manager });
      const exporter = new QueryExporter({
        datasource,
        defaultOptions: { toResponse: { directory } },
      });
      const response = await exporter.toResponse({
        sql: sql`SELECT range AS id FROM range(100000)`,
        format: { type: "csv", header: false },
      });

      await expect(
        datasource.query(sql`SELECT 1 AS one`)
      ).resolves.toMatchObject({ data: [{ one: 1 }] });

      // not needed anymore to read the file
      await manager.close();

      await expect(response.text()).resolves.toMatch(/99999\n$/);

      await expectEmptyDirectory(directory);
    });

    it("refuses invalid default options", ({ conn }) => {
      const datasource = new DuckdbDatasource({ connection: conn });

      expect(
        () =>
          new QueryExporter({
            datasource,
            defaultOptions: { toResponse: { directory: " " } },
          })
      ).toThrow("directory must be a non-empty path");

      for (const [name, toResponse] of [
        ["idleTimeoutMs", { idleTimeoutMs: 0 }],
        ["maxStreamTimeMs", { maxStreamTimeMs: Number.NaN }],
      ] as const) {
        expect(
          () =>
            new QueryExporter({ datasource, defaultOptions: { toResponse } })
        ).toThrow(`${name} must be a positive number`);
      }
    });

    it("refuses an idleTimeoutMs longer than its maxStreamTimeMs", async ({
      conn,
      directory,
    }) => {
      const datasource = new DuckdbDatasource({ connection: conn });
      const toResponse = { idleTimeoutMs: 2000, maxStreamTimeMs: 1000 };
      const params = {
        sql: sql`SELECT 1 AS one`,
        format: { type: "csv" },
        directory,
      } as const;
      const message =
        "idleTimeoutMs (2000) can't be longer than maxStreamTimeMs (1000)";

      expect(
        () => new QueryExporter({ datasource, defaultOptions: { toResponse } })
      ).toThrow(message);
      await expect(
        new QueryExporter({ datasource }).toResponse({
          ...params,
          ...toResponse,
        })
      ).rejects.toThrow(message);
      await expect(readdir(directory)).resolves.toStrictEqual([]);

      const exporter = new QueryExporter({
        datasource,
        defaultOptions: { toResponse: { idleTimeoutMs: 2000 } },
      });
      for (const accepted of [
        // set in different places, or against a default
        { maxStreamTimeMs: 1000 },
        { idleTimeoutMs: 60 * 60_000 },
        // disabled, only the total time matters
        { idleTimeoutMs: Infinity, maxStreamTimeMs: 1000 },
        { idleTimeoutMs: 1000, maxStreamTimeMs: 1000 },
      ]) {
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        const response = await exporter.toResponse({ ...params, ...accepted });

        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await expect(response.text()).resolves.toContain("one");
      }
    });

    it("does not time out a response read in time", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const response = await exporter.toResponse({
        sql: sql`SELECT range AS id FROM range(100000)`,
        format: { type: "csv", header: false },
        directory,
        idleTimeoutMs: 200,
      });
      const length = Number(response.headers.get("content-length"));
      const body = await response.arrayBuffer();

      expect(body.byteLength).toBe(length);

      await expectEmptyDirectory(directory);
      // Past the timeout: nothing left to fail
      await setTimeout(250);
    });

    it("removes its directory when the query can't be compiled", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      // Query of an older @flowblade/sql-tag, without compile()
      const outdated = { sql: "SELECT 1", text: "SELECT 1", values: [] };

      await expect(
        exporter.toResponse({
          sql: outdated as never,
          format: { type: "csv" },
          directory,
        })
      ).rejects.toThrow(TypeError);
      await expect(readdir(directory)).resolves.toStrictEqual([]);
    });

    it("rejects an invalid idleTimeoutMs", async ({ conn, directory }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });

      await expect(
        exporter.toResponse({
          sql: sql`SELECT 1`,
          format: { type: "csv" },
          directory,
          idleTimeoutMs: 0,
        })
      ).rejects.toThrow("idleTimeoutMs must be a positive number");
      await expect(readdir(directory)).resolves.toStrictEqual([]);
    });

    it("uses the given filename and additional headers", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const response = await exporter.toResponse({
        sql: sql`SELECT 1 AS one`,
        format: { type: "csv" },
        directory,
        filename: 'été "2026".csv',
        headers: { "Cache-Control": "no-store", "Content-Type": "ignored" },
      });
      await response.body?.cancel();

      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("content-type")).toBe(
        "text/csv; charset=utf-8"
      );
      expect(response.headers.get("content-disposition")).toBe(
        `attachment; filename="_t_ _2026_.csv"; filename*=UTF-8''%C3%A9t%C3%A9%20%222026%22.csv`
      );
    });

    it("serves a compressed CSV as a compressed file download", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });
      const response = await exporter.toResponse({
        sql: sql`SELECT 1 AS one`,
        format: { type: "csv", header: true, compression: "gzip" },
        directory,
      });

      expect(response.headers.get("content-type")).toBe("application/gzip");
      expect(response.headers.get("content-encoding")).toBeNull();
      expect(response.headers.get("content-disposition")).toContain(
        'filename="export.csv.gz"'
      );

      const body = new Uint8Array(await response.arrayBuffer());

      expect(gunzipSync(body).toString()).toBe("one\n1\n");
    });

    it("removes the temporary directory when the export fails", async ({
      conn,
      directory,
    }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });

      await expect(
        exporter.toResponse({
          sql: sql`SELECT * FROM missing_export_table`,
          format: { type: "csv" },
          directory,
        })
      ).rejects.toThrow("missing_export_table");
      await expect(readdir(directory)).resolves.toStrictEqual([]);
    });

    it("rejects an empty directory", async ({ conn }) => {
      const exporter = new QueryExporter({
        datasource: new DuckdbDatasource({ connection: conn }),
      });

      await expect(
        exporter.toResponse({
          sql: sql`SELECT 1`,
          format: { type: "csv" },
          directory: " ",
        })
      ).rejects.toThrow("directory must be a non-empty path");
    });
  });
});

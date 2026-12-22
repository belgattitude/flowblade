import type { DuckDBConnection } from "@duckdb/node-api";
import { QErrors } from "@flowblade/core";
import type { DatasourceInterface } from "@flowblade/core";
import { DuckdbDatasource, sql } from "@flowblade/source-duckdb";
import type { Kysely } from "kysely";
import { beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as z from "zod";

import { openDuckdbTestMemoryDb } from "#tests/utils/create-duckdb-test-memory-db.ts";
import { createDummyKyselyDb } from "#tests/utils/create-dummy-kysely-db.ts";

import { CrossQuery, kyselySource } from "../../../src/cross-query/index.ts";
import { QueryExporter } from "../../../src/export/query-exporter.ts";
import { DuckSecretsManager } from "../../../src/index.ts";

// Created in ./global-setup.ts
const container = "exports";

type PgDB = { user: { id: number; name: string } };
type MssqlDB = { order: { user_id: number; total: number } };

/**
 * Fake of a flowblade datasource with a query builder (ie: `KyselyDatasource`):
 * the dummy driver returns no rows, `stream` yields the given ones.
 */
const createFakeDatasource = <
  TDatabase extends Record<string, Record<string, unknown>>,
>(
  type: "postgresql" | "mssql",
  stream: () => AsyncGenerator
) =>
  ({
    queryBuilder: createDummyKyselyDb<TDatabase>(type),
    stream: vi.fn<typeof stream>(stream),
  }) as unknown as DatasourceInterface & { queryBuilder: Kysely<TDatabase> };

const createSources = (options?: { failOrders?: boolean }) => {
  return {
    users: kyselySource(
      createFakeDatasource<PgDB>("postgresql", async function* users() {
        await Promise.resolve();
        yield { id: 1, name: "a" };
        yield { id: 2, name: "b" };
      }),
      {
        query: (qb) => qb.selectFrom("user").select(["id", "name"]),
        schema: z.strictObject({ id: z.int32(), name: z.string() }),
      }
    ),
    orders: kyselySource(
      createFakeDatasource<MssqlDB>("mssql", async function* orders() {
        await Promise.resolve();
        if (options?.failOrders === true) {
          throw new Error("mssql is down");
        }
        yield { user_id: 1, total: 10 };
        yield { user_id: 1, total: 5 };
        yield { user_id: 2, total: 7 };
      }),
      {
        query: (qb) => qb.selectFrom("order").select(["user_id", "total"]),
        schema: z.strictObject({ user_id: z.int32(), total: z.int32() }),
      }
    ),
  };
};

describe("CrossQuery export to Azure Blob Storage e2e tests", () => {
  let conn: DuckDBConnection;
  let datasource: DuckdbDatasource;
  let cross: CrossQuery;
  let exporter: QueryExporter;

  const listBlobs = async (prefix: string): Promise<string[]> => {
    const { data } = await datasource.queryOrThrow<{ file: string }[]>(
      sql`SELECT file FROM glob(${`az://${container}/${prefix}/**`}) ORDER BY file`
    );
    return data.map(({ file }) => file);
  };

  const countMaterializedTables = async (): Promise<number> => {
    const reader = await conn.runAndReadAll(
      "SELECT count(*) AS count FROM duckdb_tables() WHERE table_name LIKE '\\_mat\\_%' ESCAPE '\\'"
    );
    return Number(reader.getRowObjectsJS()[0]?.count);
  };

  beforeAll(async () => {
    // The emulator is started once in ./global-setup.ts
    const { connectionString } = inject("azurite");
    const duckDb = await openDuckdbTestMemoryDb({
      max_memory: "256M",
      threads: 1,
    });
    ({ conn } = duckDb);
    datasource = new DuckdbDatasource({ connection: conn });
    cross = new CrossQuery({ duckdb: datasource });
    exporter = new QueryExporter({ datasource });
    await new DuckSecretsManager(conn).create({
      name: "cross_exports_azurite",
      type: "azure",
      connectionString,
      scope: `az://${container}/`,
    });

    return () => {
      duckDb.close();
    };
  }, 60_000);

  it("exports the join of several sources to a Parquet blob, and drops the tables", async () => {
    const url = `az://${container}/cross/totals.parquet`;

    const exported = await exporter.toObjectStorage({
      source: cross.queryBuilder.with(createSources()).sql(
        ({ ref }) => sql`
        SELECT u.name, CAST(sum(o.total) AS INTEGER) AS total
        FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
        GROUP BY 1 ORDER BY 1`
      ),
      format: { type: "parquet", compression: "zstd" },
      url,
    });

    expect(exported).toStrictEqual({
      url,
      contentType: "application/vnd.apache.parquet",
      rowCount: 2,
      timeMs: expect.any(Number),
    });

    const { data } = await datasource.queryOrThrow(
      sql`SELECT name, total::INTEGER AS total FROM read_parquet(${url}) ORDER BY name`
    );

    expect(data).toStrictEqual([
      { name: "a", total: 15 },
      { name: "b", total: 7 },
    ]);
    await expect(countMaterializedTables()).resolves.toBe(0);
  });

  it("exports CSV with the exporter options", async () => {
    const url = `az://${container}/cross/totals.csv`;

    const exported = await exporter.toObjectStorage({
      source: cross.queryBuilder.with(createSources()).sql(
        ({ ref }) => sql`
        SELECT u.name, CAST(sum(o.total) AS INTEGER) AS total
        FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
        GROUP BY 1`
      ),
      format: { type: "csv", header: true },
      mapQuery: (query) => sql`SELECT * FROM (${query}) ORDER BY name`,
      selectColumns: { name: "Name", total: "Total" },
      url,
    });

    expect(exported.rowCount).toBe(2);
    expect(exported.contentType).toBe("text/csv; charset=utf-8");

    const { data } = await datasource.queryOrThrow(
      sql`SELECT "Name", "Total"::INTEGER AS "Total" FROM read_csv(${url}) ORDER BY "Name"`
    );

    expect(data).toStrictEqual([
      { Name: "a", Total: 15 },
      { Name: "b", Total: 7 },
    ]);
  });

  it("uploads nothing and drops the tables when a source fails", async () => {
    const error = await exporter
      .toObjectStorage({
        source: cross.queryBuilder
          .with(createSources({ failOrders: true }))
          .sql(({ ref }) => sql`SELECT * FROM ${ref.users}`),
        format: { type: "csv" },
        url: `az://${container}/cross-source-failure/users.csv`,
      })
      .catch((error_: unknown) => error_);

    expect(error).toBeInstanceOf(QErrors.QueryFailed);
    expect((error as Error).message).toMatch(
      /Can't materialize source 'orders'.*mssql is down/
    );
    await expect(listBlobs("cross-source-failure")).resolves.toStrictEqual([]);
    await expect(countMaterializedTables()).resolves.toBe(0);
  });

  it("drops the tables when the export itself fails", async () => {
    await expect(
      exporter.toObjectStorage({
        source: cross.queryBuilder.with(createSources()).sql(
          ({ ref }) => sql`
          SELECT CASE WHEN id = 2 THEN error('boom') ELSE id END AS id
          FROM ${ref.users}`
        ),
        format: { type: "csv" },
        url: `az://${container}/cross-export-failure/users.csv`,
      })
    ).rejects.toThrow("boom");

    await expect(countMaterializedTables()).resolves.toBe(0);
  });

  it("throws the abort reason and uploads nothing when aborted", async () => {
    const reason = new Error("stop");

    const error = await exporter
      .toObjectStorage({
        source: cross.queryBuilder
          .with(createSources())
          .sql(({ ref }) => sql`SELECT * FROM ${ref.users}`),
        format: { type: "csv" },
        url: `az://${container}/cross-aborted/users.csv`,
        signal: AbortSignal.abort(reason),
      })
      .catch((error_: unknown) => error_);

    // an export given an aborted signal throws the reason (QueryExporter)
    expect(error).toBe(reason);
    await expect(listBlobs("cross-aborted")).resolves.toStrictEqual([]);
    await expect(countMaterializedTables()).resolves.toBe(0);
  });
});

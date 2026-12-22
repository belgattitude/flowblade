import { DBSQLClient } from "@databricks/sql";
import { DuckDBInstance } from "@duckdb/node-api";
import { sql } from "@flowblade/sql-tag";
import { zodCodecs } from "@flowblade/sqlduck";
import { CrossQuery, databricksSource } from "@flowblade/sqlduck/cross-query";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as z from "zod";

import { DatabricksDatasource } from "../../src/index.ts";

const { DATABRICKS_HOST, DATABRICKS_HTTP_PATH, DATABRICKS_TOKEN } = process.env;
const hasWorkspace = Boolean(
  DATABRICKS_HOST && DATABRICKS_HTTP_PATH && DATABRICKS_TOKEN
);

// Needs a Databricks SQL warehouse, see env.test
describe.skipIf(!hasWorkspace)("CrossQuery databricks e2e", () => {
  const client = new DBSQLClient();
  let ds: DatabricksDatasource;
  let cross: CrossQuery;
  let closeAll: () => Promise<void>;

  beforeAll(async () => {
    await client.connect({
      host: DATABRICKS_HOST!,
      path: DATABRICKS_HTTP_PATH!,
      token: DATABRICKS_TOKEN!,
    });
    const session = await client.openSession();
    ds = new DatabricksDatasource({ connection: session });
    const instance = await DuckDBInstance.create(":memory:");
    const conn = await instance.connect();
    cross = new CrossQuery({
      duckdb: conn,
      concurrency: 4,
      dedupeConcurrentLoads: true,
    });
    closeAll = async () => {
      await cross.close();
      conn.closeSync();
      instance.closeSync();
      await session.close();
    };
  });

  afterAll(async () => {
    await closeAll?.();
    await client.close();
  });

  it("joins two databricks queries in duckdb", async () => {
    const count = 5000;
    const statement = cross.queryBuilder
      .with({
        users: databricksSource(ds, {
          query: sql<{ id: number; name: string }>`
            SELECT id, concat('name-', id) AS name FROM range(0, ${count})`,
          schema: z.strictObject({ id: z.number(), name: z.string() }),
        }),
        sales: databricksSource(ds, {
          query: sql<{ user_id: number; total: number; day: Date }>`
            SELECT id AS user_id, CAST(1.25 AS DECIMAL(10, 2)) AS total,
              TIMESTAMP'2024-03-05 10:20:30' AS day
            FROM range(0, ${count})`,
          schema: z.strictObject({
            user_id: z.number(),
            total: z.number().multipleOf(0.01),
            day: zodCodecs.dateToString,
          }),
        }),
      })
      .sql(
        ({ ref }) => sql<Record<string, unknown>>`
          SELECT CAST(count(*) AS INTEGER) AS n, CAST(sum(s.total) AS DOUBLE) AS total,
            CAST(min(s.day) AS VARCHAR) AS day, max(u.name) AS name
          FROM ${ref.users} u JOIN ${ref.sales} s ON s.user_id = u.id`
      );
    const { data, error, meta } = await cross.query(statement);

    expect(error).toBeUndefined();
    expect(data).toStrictEqual([
      {
        n: count,
        total: count * 1.25,
        day: "2024-03-05 10:20:30",
        name: "name-999",
      },
    ]);
    expect(
      meta
        .getSpansByType("materialization")
        .map((span) => [span.alias, span.sourceDatabase, span.affectedRows])
    ).toStrictEqual([
      ["users", "databricks", count],
      ["sales", "databricks", count],
    ]);
  });

  it("returns the error of an unknown table", async () => {
    const source = databricksSource(ds, {
      query: sql`SELECT id FROM does_not_exist_xyz`,
      schema: z.strictObject({ id: z.number() }),
    });
    const { error } = await cross.query(
      cross.queryBuilder
        .with({ source })
        .sql(({ ref }) => sql`SELECT * FROM ${ref.source}`)
    );

    expect(error?.code).toBe("QUERY_FAILED");
    expect(error?.message).toContain("TABLE_OR_VIEW_NOT_FOUND");
  });
});

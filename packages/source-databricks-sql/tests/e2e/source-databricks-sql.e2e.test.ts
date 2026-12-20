import { DBSQLClient } from "@databricks/sql";
import { sql } from "@flowblade/sql-tag";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DatabricksDatasource } from "../../src/index.ts";

const { DATABRICKS_HOST, DATABRICKS_HTTP_PATH, DATABRICKS_TOKEN } = process.env;
const hasWorkspace = Boolean(
  DATABRICKS_HOST && DATABRICKS_HTTP_PATH && DATABRICKS_TOKEN
);

// Needs a Databricks SQL warehouse, see env.test
describe.skipIf(!hasWorkspace)("source-databricks-sql e2e", () => {
  const client = new DBSQLClient();
  let ds: DatabricksDatasource;
  let closeSession: () => Promise<unknown>;

  beforeAll(async () => {
    await client.connect({
      host: DATABRICKS_HOST!,
      path: DATABRICKS_HTTP_PATH!,
      token: DATABRICKS_TOKEN!,
    });
    const session = await client.openSession();
    closeSession = () => session.close();
    ds = new DatabricksDatasource({ connection: session });
  });

  afterAll(async () => {
    await closeSession();
    await client.close();
  });

  it("should run a query with positional parameters", async () => {
    const { data, error } = await ds.query(
      sql<{ a: number; b: string }>`SELECT ${1} AS a, ${"x"} AS b`
    );
    expect(error).toBeUndefined();
    expect(data).toStrictEqual([{ a: 1, b: "x" }]);
  });

  it("should stream the rows", async () => {
    const rows = await Array.fromAsync(
      ds.stream(sql<{ id: number }>`SELECT id FROM range(0, 2500)`, {
        chunkSize: 1000,
      })
    );
    expect(rows).toHaveLength(2500);
  });

  it("should return a QUERY_FAILED error for an unknown table", async () => {
    const { error } = await ds.query(sql`SELECT * FROM does_not_exist_xyz`);
    expect(error?.code).toBe("QUERY_FAILED");
  });
});

import { DuckDBInstance } from "@duckdb/node-api";
import type { DuckDBConnection } from "@duckdb/node-api";
import { sql } from "@flowblade/sql-tag";
import { zodCodecs } from "@flowblade/sqlduck";
import { CrossQuery, databricksSource } from "@flowblade/sqlduck/cross-query";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as z from "zod";

import {
  createFakeOperation,
  createFakeSession,
} from "../../tests/utils/fake-session.ts";
import { DatabricksDatasource } from "../index.ts";

describe("CrossQuery with a DatabricksDatasource", () => {
  let instance: DuckDBInstance;
  let conn: DuckDBConnection;

  beforeEach(async () => {
    instance = await DuckDBInstance.create(":memory:");
    conn = await instance.connect();
  });

  afterEach(() => {
    conn.closeSync();
    instance.closeSync();
  });

  const createDs = (operation: ReturnType<typeof createFakeOperation>) => {
    const fake = createFakeSession(operation);
    return {
      ...fake,
      ds: new DatabricksDatasource({ connection: fake.session }),
    };
  };

  const schema = z.strictObject({ id: z.int32(), name: z.string() });
  const rows = [
    { id: 1, name: "a" },
    { id: 2, name: "b" },
  ];

  it("loads and joins a databricks query", async () => {
    const { ds, executeStatement, operation } = createDs(
      createFakeOperation({ rows })
    );
    const cross = new CrossQuery({ duckdb: conn });
    const users = databricksSource(ds, {
      query: sql<{ id: number; name: string }>`
        SELECT id, name FROM ${sql.identifier("main", "user")} WHERE id > ${0}`,
      schema,
    });
    const statement = cross.queryBuilder
      .with({ users })
      .kysely(({ db }) =>
        db.selectFrom("users").select(["id", "name"]).orderBy("id", "desc")
      );
    const result = await cross.query(statement);

    expect(result.error).toBeUndefined();
    expect(result.data).toStrictEqual(rows.toReversed());

    // the sql of databricks, with its parameters
    const [source] = statement.compile().sources;

    expect(source).toMatchObject({
      alias: "users",
      parameters: [0],
      sourceDatabase: "databricks",
    });
    expect(source?.sql).toContain("FROM `main`.`user` WHERE id > ?");
    expect(executeStatement).toHaveBeenCalledExactlyOnceWith(source?.sql, {
      ordinalParameters: [0],
    });
    expect(operation.close).toHaveBeenCalledOnce();
    expect(result.meta.getSpansByType("materialization")[0]).toMatchObject({
      sourceDatabase: "databricks",
      affectedRows: 2,
    });
  });

  it("converts the values of the driver", async () => {
    const day = new Date("2024-03-05T10:20:30.000Z");
    const { ds } = createDs(
      createFakeOperation({
        rows: [
          {
            big: 9_007_199_254,
            price: 12.34,
            day,
            tags: ["x", "y"],
            info: { a: 1 },
            flag: true,
            none: null,
          },
        ],
      })
    );
    const cross = new CrossQuery({ duckdb: conn });
    const source = databricksSource(ds, {
      query: sql<{
        big: number;
        price: number;
        day: Date;
        tags: string[];
        info: { a: number };
        flag: boolean;
        none: string | null;
      }>`SELECT * FROM t`,
      schema: z.strictObject({
        big: z.number(),
        price: z.number().multipleOf(0.01),
        day: zodCodecs.dateToString,
        tags: z.array(z.string()),
        info: z.strictObject({ a: z.int32() }),
        flag: z.boolean(),
        none: z.string().nullable(),
      }),
    });
    const { data, error } = await cross.query(
      cross.queryBuilder.with({ source }).sql(
        ({ ref }) => sql`
          SELECT CAST(big AS VARCHAR) AS big, CAST(price AS VARCHAR) AS price,
            CAST(day AS VARCHAR) AS day, len(tags) AS tags, info.a AS a, flag, none
          FROM ${ref.source}`
      )
    );

    expect(error).toBeUndefined();
    expect(data).toMatchObject([
      {
        big: "9007199254",
        price: "12.34",
        day: "2024-03-05 10:20:30",
        a: 1,
        flag: true,
        none: null,
      },
    ]);
  });

  it("supports the cache and the deduplication", async () => {
    const { ds, executeStatement } = createDs(createFakeOperation({ rows }));
    const cross = new CrossQuery({ duckdb: conn, dedupeConcurrentLoads: true });
    const run = async (minId: number, cached: boolean) => {
      const users = databricksSource(ds, {
        query: sql`SELECT id, name FROM user WHERE id > ${minId}`,
        schema,
        ...(cached ? { cache: { namespace: "databricks", ttl: "1m" } } : {}),
      });
      const result = await cross.query(
        cross.queryBuilder
          .with({ users })
          .sql(({ ref }) => sql<{ id: number }>`SELECT id FROM ${ref.users}`)
      );
      return result.meta.getSpansByType("materialization")[0]?.origin;
    };

    await expect(
      Promise.all([run(0, false), run(0, false)])
    ).resolves.toStrictEqual(["loaded", "deduped"]);
    expect(executeStatement).toHaveBeenCalledOnce();

    await expect(run(0, true)).resolves.toBe("cache-miss");
    await expect(run(0, true)).resolves.toBe("cache-hit");
    // another parameter is another table
    await expect(run(1, true)).resolves.toBe("cache-miss");

    expect(executeStatement).toHaveBeenCalledTimes(3);

    await cross.close();
  });

  it("returns the error of databricks", async () => {
    const { ds } = createDs(
      createFakeOperation({ fetchError: new Error("[TABLE_NOT_FOUND] nope") })
    );
    const cross = new CrossQuery({ duckdb: conn });
    const users = databricksSource(ds, { query: sql`SELECT 1`, schema });
    const { error } = await cross.query(
      cross.queryBuilder
        .with({ users })
        .sql(({ ref }) => sql`SELECT * FROM ${ref.users}`)
    );

    expect(error?.code).toBe("QUERY_FAILED");
    expect(error?.message).toContain("[TABLE_NOT_FOUND] nope");
  });
});

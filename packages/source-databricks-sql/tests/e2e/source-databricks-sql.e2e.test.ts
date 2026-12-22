import { DBSQLClient } from "@databricks/sql";
import { QErrors } from "@flowblade/core";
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

  it("should quote the identifiers", async () => {
    const table = sql.identifier("we`ird t");
    const column = sql.identifier("na`me [x]");
    const { data, error } = await ds.query(sql`
      WITH ${table} AS (SELECT ${"a"} AS ${column})
      SELECT ${column} FROM ${table}
      ${sql.where([sql`${column} = ${"a"}`])}
    `);

    expect(error).toBeUndefined();
    expect(data).toStrictEqual([{ "na`me [x]": "a" }]);

    const { error: schemaError } = await ds.query(
      sql`SELECT 1 FROM ${sql.identifier("system", "information_schema", "schemata")} LIMIT 1`
    );

    expect(schemaError).toBeUndefined();
  });

  it("should match a list with sql.in, even when it is empty", async () => {
    const id = sql`id`;
    const { data, error } = await ds.query(sql<Record<string, number>>`
      SELECT
        count_if(${sql.in(id, [1, 2])}) AS a,
        count_if(${sql.notIn(id, [1, 2])}) AS b,
        count_if(${sql.in(id, [])}) AS c,
        count_if(${sql.notIn(id, [])}) AS d
      FROM range(0, 5)
    `);

    expect(error).toBeUndefined();
    expect(data).toStrictEqual([{ a: 2, b: 3, c: 0, d: 5 }]);
  });

  it("should match a text literally with sql.like", async () => {
    const names = [
      "Ada",
      "ADA",
      "50%",
      "500",
      "a_b",
      "aXb",
      "a!b",
      "a!%b",
      "[ab]",
      "back\\slash",
      "back\\%",
    ];
    const texts = ["Ada", "50%", "_", "!", "!%", "\\", "\\%", "%", "[ab]", "["];
    const matchers = {
      contains: (name: string, text: string) => name.includes(text),
      startsWith: (name: string, text: string) => name.startsWith(text),
      endsWith: (name: string, text: string) => name.endsWith(text),
    };
    const searches = texts.flatMap((text) =>
      Object.entries(matchers).flatMap(([method, matches]) =>
        [false, true].map((ignoreCase) => {
          return {
            label: `${method} ${text} ${ignoreCase}`,
            like: sql.like({
              [method]: text,
              ignoreCase,
            } as unknown as Parameters<typeof sql.like>[0]),
            isMatch: (name: string) =>
              ignoreCase
                ? matches(name.toLowerCase(), text.toLowerCase())
                : matches(name, text),
          };
        })
      )
    );
    // A single query: one column by search
    const { data, error } = await ds.query(sql<Record<string, unknown>>`
      SELECT name, ${sql.join(
        searches.map(
          ({ like }, i) => sql`name ${like} AS ${sql.identifier(`s${i}`)}`
        )
      )}
      FROM (VALUES ${sql.bulk(names.map((name) => [name]))}) AS t(name)
    `);

    expect(error).toBeUndefined();

    const rows = new Map((data ?? []).map((row) => [row.name, row]));
    const found = searches.map(({ label }, i) => [
      label,
      names.filter((name) => rows.get(name)?.[`s${i}`] === true),
    ]);

    expect(found).toStrictEqual(
      searches.map(({ label, isMatch }) => [
        label,
        names.filter((name) => isMatch(name)),
      ])
    );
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

  it("should return the single row, or null, with queryOne", async () => {
    const one = await ds.queryOne(sql<{ a: number }>`SELECT ${1} AS a`);

    expect(one.data).toStrictEqual({ a: 1 });

    const none = await ds.queryOne(sql`SELECT 1 AS a WHERE 1 = 0`);

    expect(none.data).toBeNull();

    const many = await ds.queryOne(sql`SELECT id FROM range(0, 3)`);

    expect(many.error?.code).toBe("TOO_MANY_RESULTS");
  });

  it("should forward the query tags", async () => {
    const { error } = await ds.query(sql`SELECT 1`, {
      queryTags: { app: "flowblade-e2e" },
    });

    expect(error).toBeUndefined();
  });

  describe("value conversions", () => {
    it("should convert the types as the driver does", async () => {
      const { data, error } = await ds.query(sql`
        SELECT
          CAST(12.34 AS DECIMAL(10, 2)) AS dec,
          CAST(1.5 AS FLOAT) AS f,
          DATE'2024-03-05' AS d,
          TIMESTAMP'2024-03-05 10:20:30' AS ts,
          array(1, 2, 3) AS arr,
          named_struct('a', 1, 'b', 'x') AS st,
          map('k', 1) AS m,
          true AS flag,
          CAST(NULL AS STRING) AS nul,
          'é' AS str
      `);

      expect(error).toBeUndefined();
      expect(data).toStrictEqual([
        {
          // DECIMAL as number
          dec: 12.34,
          f: 1.5,
          // DATE and TIMESTAMP as Date objects (not JSON strings)
          d: new Date("2024-03-05T00:00:00.000Z"),
          ts: new Date("2024-03-05T10:20:30.000Z"),
          // complex types parsed from JSON
          arr: [1, 2, 3],
          st: { a: 1, b: "x" },
          m: { k: 1 },
          flag: true,
          nul: null,
          str: "é",
        },
      ]);
    });

    it("should lose the precision of a BIGINT above 2^53, cast it to STRING to keep it", async () => {
      const { data } = await ds.queryOneOrThrow(sql`
        SELECT
          CAST(9007199254740993 AS BIGINT) AS big,
          CAST(CAST(9007199254740993 AS BIGINT) AS STRING) AS big_str
      `);

      // 2^53 + 1 isn't representable as a number
      expect(data).toStrictEqual({
        big: 9_007_199_254_740_992,
        big_str: "9007199254740993",
      });
    });

    it("should return an empty array for a statement without rows", async () => {
      const { data, error } = await ds.query(sql`SELECT 1 AS a WHERE 1 = 0`);

      expect(error).toBeUndefined();
      expect(data).toStrictEqual([]);
    });
  });

  describe("abort", () => {
    // heavy enough to run far longer than the abort delay
    const slow = sql`
      SELECT count(*) AS c
      FROM range(0, 3000000000) a
      CROSS JOIN range(0, 3000000000) b
      WHERE (a.id + b.id) % 7 = 0
    `;

    it("should cancel a running query and return ABORTED", async () => {
      const reason = new Error("stop");
      const controller = new AbortController();
      setTimeout(() => {
        controller.abort(reason);
      }, 2000);
      const start = Date.now();
      const { data, error } = await ds.query(slow, {
        signal: controller.signal,
      });

      expect(data).toBeUndefined();
      expect(error?.code).toBe("ABORTED");
      expect(error?.cause).toBe(reason);
      // returned well before the query could finish
      expect(Date.now() - start).toBeLessThan(30_000);
    });

    it("should stay usable after an abort", async () => {
      const { data } = await ds.queryOneOrThrow(
        sql<{ a: number }>`SELECT 1 AS a`
      );

      expect(data).toStrictEqual({ a: 1 });
    });

    it("should throw Aborted from queryOrThrow when already aborted", async () => {
      await expect(
        ds.queryOrThrow(sql`SELECT 1`, { signal: AbortSignal.abort() })
      ).rejects.toBeInstanceOf(QErrors.Aborted);
    });

    it("should abort a stream", async () => {
      const controller = new AbortController();
      setTimeout(() => {
        controller.abort(new Error("stop"));
      }, 2000);
      const error = await Array.fromAsync(
        ds.stream(slow, { signal: controller.signal })
      ).catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.Aborted);
    });
  });
});

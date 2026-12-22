import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, describe, it } from "vitest";

import { type LikeOptions, sql, type SqlTag } from "../src";
import { defineDialectTests } from "./utils/define-dialect-tests";

const getDDLCreateTableProduct = () => sql`
  CREATE TABLE product (
     product_id SERIAL PRIMARY KEY,
     name TEXT UNIQUE,
     price DECIMAL(10,2),
     stock INTEGER,
     status TEXT,
     last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`;

describe("sql-tag pglite e2e", () => {
  const db = new PGlite();

  beforeAll(async () => {
    await db.exec(getDDLCreateTableProduct().sql);
  });

  afterAll(async () => {
    await db.exec("DROP TABLE IF EXISTS product");
  });

  it("should allow bulk", async () => {
    const insert = sql`
        INSERT INTO product (name, price, stock, status) 
        VALUES ${sql.bulk([
          ["Laptop", 999.99, 50, "active"],
          ["Keyboard", 79.99, 100, "active"],
          ["Mouse", 29.99, 200, "active"],
        ])}
    `;
    const { text, values } = insert;
    const result = await db.query(text, values, {});

    expect(result.affectedRows).toBe(3);
  });

  it("should allow adding limit", async () => {
    const limit = 1;
    const query = sql`
      SELECT unnest(ARRAY[1,2,3]) as id LIMIT ${limit}
    `;
    const { text, values } = query;
    const result = await db.query(text, values, {});

    expect(result.rows).toHaveLength(1);
  });

  it("should run a compiled query with the helpers", async () => {
    const run = async (query: SqlTag<unknown>) => {
      const compiled = query.compile({ dialect: "postgres" });
      const result = await db.query(compiled.sql, compiled.values);
      return result.rows;
    };
    const table = sql.identifier("public", 'odd "table"');
    const rows = [
      { id: 1, 'na"me': "Ada", stock: 1 },
      { id: 2, 'na"me': "Alan", stock: null },
      { id: 3, 'na"me': "Grace", stock: 3 },
    ];
    const name = sql.identifier('na"me');
    await run(sql`CREATE TABLE ${table} (id INT, ${name} TEXT, stock INT)`);
    await run(
      sql`INSERT INTO ${table} ${sql.insert(rows, ["id", 'na"me', "stock"])}`
    );
    await run(
      sql`UPDATE ${table} SET ${sql.set({ stock: sql`stock + ${10}` }, ["stock"])}
          WHERE ${sql.and([sql`id > ${1}`, sql.or([sql`${name} = ${"Grace"}`, sql`id = ${1}`])])}`
    );

    await expect(
      run(sql`SELECT * FROM ${table} WHERE ${sql.and([false])} ORDER BY id`)
    ).resolves.toStrictEqual([
      { id: 1, 'na"me': "Ada", stock: 1 },
      { id: 2, 'na"me': "Alan", stock: null },
      { id: 3, 'na"me': "Grace", stock: 13 },
    ]);
  });

  it("should match a text literally with like", async () => {
    const select = async (query: SqlTag<unknown>) => {
      const compiled = query.compile({ dialect: "postgres" });
      const result = await db.query<{ name: string }>(
        compiled.sql,
        compiled.values
      );
      return result.rows.map(({ name }) => name);
    };
    const names = [
      "Ada",
      "ADA",
      "50%",
      "500",
      "a_b",
      "aXb",
      "a!b",
      "a!%b",
      "back\\slash",
      "back\\%",
      "",
    ];
    const texts = [
      "Ada",
      "ada",
      "50%",
      "_",
      "a_b",
      "!",
      "!%",
      "\\",
      "\\%",
      "%",
      "",
    ];
    const matchers = [
      ["contains", (name: string, text: string) => name.includes(text)],
      ["startsWith", (name: string, text: string) => name.startsWith(text)],
      ["endsWith", (name: string, text: string) => name.endsWith(text)],
    ] as const;
    const actual: Record<string, unknown> = {};
    const expected: Record<string, unknown> = {};
    for (const text of texts) {
      for (const [method, matches] of matchers) {
        for (const ignoreCase of [false, true]) {
          const key = `${method} ${text} ${ignoreCase}`;
          const normalize = (value: string) =>
            ignoreCase ? value.toLowerCase() : value;
          const like = sql.like({
            [method]: text,
            ignoreCase,
          } as unknown as LikeOptions);
          actual[key] = await select(
            sql`SELECT name FROM (VALUES ${sql.bulk(names.map((name) => [name]))}) AS t(name) WHERE name ${like}`
          );
          expected[key] = names.filter((name) =>
            matches(normalize(name), normalize(text))
          );
        }
      }
    }

    expect(actual).toStrictEqual(expected);
  });
});

defineDialectTests({
  dialect: "postgres",
  isLikeCaseSensitive: true,
  connect: () => {
    const db = new PGlite();
    return {
      run: async (text, values) => {
        const { rows } = await db.query<Record<string, unknown>>(text, values);
        return rows;
      },
      close: async () => await db.close(),
    };
  },
});

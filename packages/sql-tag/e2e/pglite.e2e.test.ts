import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, describe, it } from "vitest";

import { sql, type SqlTag } from "../src";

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
});

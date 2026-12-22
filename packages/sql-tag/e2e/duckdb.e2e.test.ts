import {
  DuckDBInstance,
  type DuckDBConnection,
  type DuckDBValue,
} from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { sql, type SqlTag } from "../src";
import { likeCases, names } from "./like-cases";

describe("sql-tag duckdb e2e", () => {
  let instance: DuckDBInstance;
  let connection: DuckDBConnection;

  const run = async (query: SqlTag<unknown>) => {
    const compiled = query.compile({ dialect: "duckdb" });
    const result = await connection.runAndReadAll(
      compiled.sql,
      compiled.values as DuckDBValue[]
    );
    return result.getRowObjects();
  };

  beforeAll(async () => {
    instance = await DuckDBInstance.create(":memory:");
    connection = await instance.connect();
  });

  afterAll(() => {
    connection.closeSync();
    instance.closeSync();
  });

  it("should insert, update and filter", async () => {
    const table = sql.identifier("memory", "main", 'we"ird');
    await run(
      sql`CREATE TABLE ${table} (id INTEGER, name TEXT, active BOOLEAN)`
    );
    const rows = [
      { id: 1, name: "a", active: true },
      { id: 2, name: "b", active: false },
      { id: 3, name: "c", active: true },
    ];
    await run(
      sql`INSERT INTO ${table} ${sql.insert(rows, ["id", "name", "active"])}`
    );
    await run(
      sql`UPDATE ${table} SET ${sql.set({ name: "d" }, ["name"])} WHERE id = ${3}`
    );
    const getNames = async (params: { ids?: number[]; active?: boolean }) => {
      const found = await run(sql`
        SELECT name FROM ${table}
        ${sql.where([
          params.ids !== undefined && sql`id IN (${sql.join(params.ids)})`,
          params.active !== undefined && sql`active = ${params.active}`,
        ])}
        ORDER BY id
      `);
      return found.map(({ name }) => name);
    };

    await expect(getNames({})).resolves.toStrictEqual(["a", "b", "d"]);
    await expect(getNames({ active: false })).resolves.toStrictEqual(["b"]);
    await expect(
      getNames({ ids: [2, 3], active: true })
    ).resolves.toStrictEqual(["d"]);
  });

  it("should write numbers where a parameter is refused", async () => {
    const rows = await run(sql`
      SELECT (1.239::DECIMAL(${sql.number(10)}, ${sql.number(2)}))::VARCHAR AS price
      FROM range(10) USING SAMPLE ${sql.number(1)} ROWS
    `);

    expect(rows).toStrictEqual([{ price: "1.24" }]);
  });

  it.each(likeCases)(
    "should match a text literally: $label",
    async ({ options, expected, expectedIgnoreCase }) => {
      const getMatches = async (ignoreCase: boolean) => {
        const rows = await run(sql`
        SELECT name FROM (VALUES ${sql.bulk(names.map((name) => [name]))}) AS t(name)
        WHERE name ${sql.like({ ...options, ignoreCase })}
      `);
        return rows.map(({ name }) => name);
      };

      await expect(getMatches(false)).resolves.toStrictEqual(expected);
      await expect(getMatches(true)).resolves.toStrictEqual(expectedIgnoreCase);
    }
  );
});

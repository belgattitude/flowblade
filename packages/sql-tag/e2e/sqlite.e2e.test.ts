import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import { afterAll, describe, expect, it } from "vitest";

import { sql, type SqlTag } from "../src";
import { likeCases, names } from "./like-cases";

describe("sql-tag sqlite e2e", () => {
  const db = new DatabaseSync(":memory:");
  const run = (query: SqlTag<unknown>) => {
    const compiled = query.compile({ dialect: "sqlite" });
    return db
      .prepare(compiled.sql)
      .all(...(compiled.values as SQLInputValue[]))
      .map((row) => {
        return { ...row };
      });
  };

  afterAll(() => {
    db.close();
  });

  it("should quote the identifiers and send the parameters", () => {
    const table = sql.identifier("main", 'we"ird [t]');
    run(sql`CREATE TABLE ${table} (id INTEGER, name TEXT)`);
    const rows = [
      { id: 1, name: "a" },
      { id: 2, name: "b" },
    ];
    run(sql`INSERT INTO ${table} ${sql.insert(rows, ["id", "name"])}`);
    run(
      sql`UPDATE ${table} SET ${sql.set({ name: "c" }, ["name"])} WHERE id = ${2}`
    );

    expect(run(sql`SELECT * FROM ${table} ORDER BY id`)).toStrictEqual([
      { id: 1, name: "a" },
      { id: 2, name: "c" },
    ]);
  });

  it.each(likeCases)(
    "should match a text literally: $label",
    ({ options, expectedIgnoreCase }) => {
      // LIKE always ignores the case of the ascii letters
      for (const ignoreCase of [false, true]) {
        const rows = run(sql`
        WITH t(name) AS (VALUES ${sql.bulk(names.map((name) => [name]))})
        SELECT name FROM t WHERE name ${sql.like({ ...options, ignoreCase })}
      `);

        expect(rows.map(({ name }) => name)).toStrictEqual(expectedIgnoreCase);
      }
    }
  );
});

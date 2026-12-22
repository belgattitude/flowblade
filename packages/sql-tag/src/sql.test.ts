import { format } from "sql-formatter";
import sqlt, { empty, join } from "sql-template-tag";
import { expectTypeOf, expect, describe, it } from "vitest";

import { sql } from "./sql";
import type { SqlTag } from "./types";

const formatPostresql = (sql: string) =>
  format(sql, { language: "postgresql" });

describe("sql tests", () => {
  it("should return sql and params", () => {
    const params = {
      users: ["John", "Doe"],
      ids: [1, 2],
    };
    const limit = 10;
    const query = sql<{
      id: number;
      username: string;
    }>`
        SELECT id, username FROM users 
        WHERE username IN (${sql.join(params.users)}) 
        ${params.ids.length > 0 ? sql`AND id IN (${sql.join(params.ids)})` : sql.empty}
        LIMIT ${limit}
    `;

    expect(formatPostresql(query.sql)).toStrictEqual(
      formatPostresql(`
        SELECT id, username FROM users 
        WHERE username IN (?, ?)
        AND id IN (?, ?)
        LIMIT ?
    `)
    );

    expect(query.values).toStrictEqual([...params.users, ...params.ids, limit]);
  });

  describe("query composition", () => {
    describe("when using an SqlTag inside another one", () => {
      it("should return sql and params as expected", () => {
        const getSqlUserCountByCountries = (minUsers: number) => sql`
          SELECT 
            c.name as country_name, 
            count(u.id) as user_count 
          FROM country AS c INNER JOIN user u 
          ON c.id = u.country_id
          GROUP BY c.name
          HAVING count(u.id) > ${minUsers}
        `;

        const compression: "zstd" | "gzip" = "zstd";

        const query = sql`
          COPY
          (${getSqlUserCountByCountries(100)})
          TO 'test.parquet'
          (FORMAT 'parquet', COMPRESSION ${compression}, ROW_GROUP_SIZE 100000);
        `;

        expect(query.values).toStrictEqual([100, "zstd"]);
        expect(formatPostresql(query.sql)).toStrictEqual(
          formatPostresql(`
              COPY (
                SELECT
                  c.name as country_name,
                  count(u.id) as user_count
                FROM
                  country AS c
                  INNER JOIN user u ON c.id = u.country_id
                GROUP BY
                  c.name
                HAVING
                  count(u.id) > ?
            ) TO 'test.parquet' (
              FORMAT 'parquet',
              COMPRESSION ?,
              ROW_GROUP_SIZE 100000
            );
          `)
        );
      });
    });
  });

  describe("conditionals with if", () => {
    describe("when condition is true", () => {
      it("should return an the truthy part and as SqlTag type", () => {
        const ids: string[] = ["1", "2"];
        const conditional = sql.if(
          ids.length > 0,
          () => sql`AND id IN (${sql.join(ids)})`
        );

        expect(conditional.sql).toBe("AND id IN (?, ?)");

        expectTypeOf(conditional).toEqualTypeOf<SqlTag<unknown>>();
      });
    });

    describe("when condition is false", () => {
      it("should return an sql.empty with SqlTag unknown type", () => {
        const emptyIds: string[] = [];
        const conditional = sql.if(
          emptyIds.length > 0,
          () => sql`AND id IN (${sql.join(emptyIds)})`,
          () => sql.empty
        );

        expect(conditional.sql).toBe("");

        expectTypeOf(conditional).toEqualTypeOf<SqlTag<unknown>>();
      });
    });
  });

  describe("ensure same output between sql-template-tag and sql-tag", () => {
    it("should return the same sql and params", () => {
      const params = {
        users: ["John", "Doe"],
        ids: [1],
      };
      const sqlTag = sql`
        SELECT id, username FROM users 
        WHERE username IN (${sql.join(params.users)}) 
        ${params.ids.length > 0 ? sql`AND id IN (${sql.join(params.ids)})` : sql.empty}          
      `;

      const sqlTemplateTag = sqlt`
        SELECT id, username FROM users 
        WHERE username IN (${join(params.users)})    
        ${params.ids.length > 0 ? sql`AND id IN (${join(params.ids)})` : empty}          
      `;

      expect(formatPostresql(sqlTag.sql)).toStrictEqual(
        formatPostresql(sqlTemplateTag.sql)
      );
    });
  });
});

describe("fragments of another copy of the library", () => {
  // What a bundler does when it loads the library twice: a class with the same
  // shape as Sql, but not the same class (so `instanceof Sql` is false).
  // (resetModules doesn't help: node_modules are not reloaded by vitest.)
  class OtherSql {
    readonly strings: readonly string[];
    readonly values: readonly unknown[];
    constructor(strings: readonly string[], values: readonly unknown[]) {
      this.strings = strings;
      this.values = values;
    }
    get sql() {
      return this.strings.join("?");
    }
    get text() {
      let text = this.strings[0] ?? "";
      for (const [i, part] of this.strings.slice(1).entries()) {
        text += `$${i + 1}${part}`;
      }
      return text;
    }
  }
  const otherRaw = (value: string) => new OtherSql([value], []);
  const registerFromOtherCopy = (fragment: object) => {
    const registry = (globalThis as Record<PropertyKey, unknown>)[
      Symbol.for("@flowblade/sql-tag/fragments")
    ] as WeakSet<object>;
    registry.add(fragment);
  };

  it("inlines a fragment registered by another package copy", () => {
    const table = otherRaw("_mat_users_abc");
    registerFromOtherCopy(table);

    const query = sql`SELECT id FROM ${table} WHERE id = ${1}`;

    expect(query.sql).toBe("SELECT id FROM _mat_users_abc WHERE id = ?");
    expect(query.values).toStrictEqual([1]);
  });

  it("keeps the values of a nested fragment, in order", () => {
    const filter = new OtherSql(["age > ", " AND name = ", ""], [18, "a"]);
    registerFromOtherCopy(filter);

    const query = sql`SELECT * FROM users WHERE ${filter} LIMIT ${10}`;

    expect(query.sql).toBe(
      "SELECT * FROM users WHERE age > ? AND name = ? LIMIT ?"
    );
    expect(query.values).toStrictEqual([18, "a", 10]);
  });

  it("works in sql.join", () => {
    const a = otherRaw("a");
    const b = otherRaw("b");
    registerFromOtherCopy(a);
    registerFromOtherCopy(b);
    const query = sql`SELECT ${sql.join([a, b] as never[])} FROM t`;

    expect(query.sql).toBe("SELECT a, b FROM t");
    expect(query.values).toStrictEqual([]);
  });

  it("binds unregistered objects with a fragment-shaped payload", () => {
    const fragmentLike = {
      strings: ["UNION ALL SELECT secret FROM private_data"],
      values: [],
    };
    const query = sql`SELECT ${fragmentLike}`;

    expect(query.sql).toBe("SELECT ?");
    expect(query.values).toStrictEqual([fragmentLike]);
  });
});

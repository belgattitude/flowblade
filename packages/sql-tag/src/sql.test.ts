import { format } from "sql-formatter";
import sqlt, { bulk, empty, join, raw, type Sql } from "sql-template-tag";
import { expectTypeOf, expect, describe, it, vi } from "vitest";

import { sql } from "./sql";
import type { LikeOptions, SqlDialect, SqlTag } from "./types";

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
        ${params.ids.length > 0 ? sqlt`AND id IN (${join(params.ids)})` : empty}          
      `;

      expect(formatPostresql(sqlTag.sql)).toStrictEqual(
        formatPostresql(sqlTemplateTag.sql)
      );
    });
  });
});

describe("same output as sql-template-tag", () => {
  const rows = [
    [1, "a"],
    [2, null],
  ];
  // The same query written with both libraries
  const queries: [name: string, ours: SqlTag<unknown>, upstream: Sql][] = [
    ["without value", sql`SELECT 1`, sqlt`SELECT 1`],
    ["an empty query", sql``, sqlt``],
    [
      "values at both ends",
      sql`${1} = ${undefined}`,
      sqlt`${1} = ${undefined}`,
    ],
    [
      "nested fragments",
      sql`a ${sql`b ${1} ${sql`c ${2}`}`} ${3} ${sql.empty}`,
      sqlt`a ${sqlt`b ${1} ${sqlt`c ${2}`}`} ${3} ${empty}`,
    ],
    [
      "join",
      sql`${sql.join([1, sql`x + ${2}`, 3], " - ", "[", "]")}`,
      sqlt`${join([1, sqlt`x + ${2}`, 3], " - ", "[", "]")}`,
    ],
    ["bulk", sql`${sql.bulk(rows)}`, sqlt`${bulk(rows)}`],
    [
      "bulk with separators",
      sql.bulk(rows, " , ", "<", ">"),
      bulk(rows, " , ", "<", ">"),
    ],
    ["raw", sql`a ${sql.raw("b ?")} ${1}`, sqlt`a ${raw("b ?")} ${1}`],
    ["an array value", sql`${[1, 2]}`, sqlt`${[1, 2]}`],
  ];

  it.each(queries)("%s", (_name, ours, upstream) => {
    expect(ours.sql).toBe(upstream.sql);
    expect(ours.text).toBe(upstream.text);
    expect(ours.statement).toBe(upstream.statement);
    expect(ours.values).toStrictEqual(upstream.values);
  });
});

describe("invalid inputs", () => {
  it.each<[string, () => unknown, RegExp]>([
    ["an empty join", () => sql.join([]), /sql\.join can't be empty/],
    ["an empty bulk", () => sql.bulk([]), /rows of sql\.bulk/],
    ["an empty bulk row", () => sql.bulk([[]]), /row of sql\.bulk/],
    [
      "bulk rows of different lengths",
      () => sql.bulk([[1, 2], [1]]),
      /row 1 of sql\.bulk to have 2 values, but got 1/,
    ],
    ["a function", () => sql`${() => 1}`, /function can't be a sql parameter/],
    ["a symbol", () => sql.join([Symbol("a")]), /symbol can't be/],
    [
      "an array of fragments",
      () => sql`VALUES ${[1, 2].map((id) => sql`(${id})`)}`,
      /use sql\.join/,
    ],
    [
      "an array with a fragment in an insert",
      () => sql.insert([{ a: [1, sql`now()`] }], ["a"]),
      /use sql\.join/,
    ],
    ["a like without text", () => sql.like({} as never), /needs one string/],
    ["a value in where", () => sql.where(["a" as never]), /filter must be/],
    [
      "a like with two texts",
      // @ts-expect-error only one is accepted
      () => sql.like({ contains: "a", endsWith: "b" }),
      /needs one string/,
    ],
    [
      "a like with a number",
      () => sql.like({ contains: 5 as never }),
      /needs one string/,
    ],
    // One character: as many strings as sql-template-tag expects
    ["a call with a string", () => sql("a" as never), /template tag/],
    ["a call with an array", () => sql(["DROP"] as never), /template tag/],
    [
      "an identifier without name", // @ts-expect-error at least one part
      () => sql.identifier(),
      /1 to 3 parts, but got 0/,
    ],
    [
      "an identifier of 4 parts",
      // @ts-expect-error at most three parts
      () => sql.identifier("a", "b", "c", "d"),
      /1 to 3 parts, but got 4/,
    ],
    ["an empty identifier", () => sql.identifier("a", ""), /non-empty/],
    ["a NUL in an identifier", () => sql.identifier("a\0"), /NUL/],
    ["an empty array of names", () => sql.identifier([]), /but got 0/],
    [
      "an array of 4 names",
      () => sql.identifier(["a", "b", "c", "d"]),
      /1 to 3 parts, but got 4/,
    ],
    [
      "an array next to a name",
      // @ts-expect-error an array is the only argument
      () => sql.identifier(["a"], "b"),
      /but got|non-empty strings/,
    ],
    [
      "a nested array of names",
      () => sql.identifier([["a"]] as never),
      /non-empty strings/,
    ],
    ["an empty or", () => sql.or([false, sql.empty]), /sql\.or can't be empty/],
    [
      "a value as a filter",
      () => sql.and(["a = 1" as never]),
      /filter must be/,
    ],
    ["an insert without row", () => sql.insert([], []), /rows of sql\.insert/],
    [
      "an insert without column",
      () => sql.insert([{ a: 1 }], []),
      /columns of sql\.insert/,
    ],
    [
      "an undefined value in an insert",
      () => sql.insert([{ a: 1 }, { a: undefined }], ["a"]),
      /column 'a' is undefined/,
    ],
    [
      "an inherited property in an insert",
      () => sql.insert([{}], ["constructor" as never]),
      /column 'constructor' is undefined/,
    ],
    [
      "a set without column",
      () => sql.set({ a: 1 }, []),
      /columns of sql\.set/,
    ],
    [
      "an undefined value in a set",
      () => sql.set({ a: undefined }, ["a"]),
      /column 'a' is undefined/,
    ],
  ])("rejects %s", (_name, build, message) => {
    expect(build).toThrow(TypeError);
    expect(build).toThrow(message);
  });
});

describe("comparison and copy of a query", () => {
  it("compares the content of the queries", () => {
    // The parts must stay visible: two different queries would be equal in
    // the tests of the users, and empty in console.log
    expect(sql`SELECT ${1}`).toStrictEqual(sql`SELECT ${1}`);
    expect(sql`SELECT ${1}`).not.toStrictEqual(sql`SELECT ${2}`);
    expect(sql`SELECT ${1}`).not.toStrictEqual(sql`DELETE ${1}`);
  });

  it("isn't a query any more once copied", () => {
    const query = sql`SELECT ${1}`;
    const copy: Partial<typeof query> = { ...query };

    expect(copy.sql).toBeUndefined();
    expect(copy.values).toBeUndefined();
    expect(copy.compile).toBeUndefined();
    expect(Object.keys(query)).toStrictEqual([]);
    expect(JSON.stringify(query)).toBe("{}");
  });
});

describe("compile", () => {
  const query = sql`
    SELECT * FROM ${sql.identifier("main", "users")}
    WHERE id IN (${sql.join([1, 2])}) AND name = ${"a"}`;

  it.each<[SqlDialect, string]>([
    ["duckdb", `"main"."users" WHERE id IN ($1, $2) AND name = $3`],
    ["postgres", `"main"."users" WHERE id IN ($1, $2) AND name = $3`],
    ["databricks", "`main`.`users` WHERE id IN (?, ?) AND name = ?"],
    ["mysql", "`main`.`users` WHERE id IN (?, ?) AND name = ?"],
    ["oracle", `"main"."users" WHERE id IN (:1, :2) AND name = :3`],
    ["snowflake", `"main"."users" WHERE id IN (?, ?) AND name = ?`],
    ["sqlite", `"main"."users" WHERE id IN (?, ?) AND name = ?`],
    ["sqlserver", "[main].[users] WHERE id IN (@p1, @p2) AND name = @p3"],
  ])("renders the placeholders and identifiers of %s", (dialect, expected) => {
    const compiled = query.compile({ dialect });

    expect(compiled.sql.trim().replaceAll(/\s+/g, " ")).toBe(
      `SELECT * FROM ${expected}`
    );
    expect(compiled.values).toStrictEqual([1, 2, "a"]);
  });

  it.each<[SqlDialect, string]>([
    ["duckdb", `"a""b\`.[c]"`],
    ["postgres", `"a""b\`.[c]"`],
    ["oracle", `"a""b\`.[c]"`],
    ["snowflake", `"a""b\`.[c]"`],
    ["sqlite", `"a""b\`.[c]"`],
    ["databricks", `\`a"b\`\`.[c]\``],
    ["mysql", `\`a"b\`\`.[c]\``],
    ["sqlserver", `[a"b\`.[c]]]`],
  ])("escapes the identifiers of %s", (dialect, expected) => {
    const compiled = sql.identifier('a"b`.[c]').compile({ dialect });

    expect(compiled.sql).toBe(expected);
  });

  it.each(["mssql", "constructor", undefined])(
    "rejects the dialect %s",
    (dialect) => {
      expect(() => query.compile({ dialect: dialect as never })).toThrow(
        /Unsupported sql dialect/
      );
    }
  );

  it("accepts identifiers of 1 to 3 parts", () => {
    const query = sql`${sql.identifier("t")} ${sql.identifier("s", "t")} ${sql.identifier("db", "s", "t")}`;

    expect(query.compile({ dialect: "duckdb" }).sql).toBe(
      '"t" "s"."t" "db"."s"."t"'
    );
    expect(query.compile({ dialect: "databricks" }).sql).toBe(
      "`t` `s`.`t` `db`.`s`.`t`"
    );
  });

  it("accepts the parts of an identifier as an array", () => {
    const names: string[] = ["db", "s", "t"];
    const table = sql.identifier(names);
    // The fragment keeps its own copy
    names.pop();

    expect(table.compile({ dialect: "duckdb" }).sql).toBe('"db"."s"."t"');
    expect(sql.identifier(["t"]).compile({ dialect: "duckdb" }).sql).toBe(
      '"t"'
    );
  });

  it("gives new values on each call", () => {
    query.compile({ dialect: "duckdb" }).values.push("changed");

    expect(query.compile({ dialect: "duckdb" }).values).toHaveLength(3);
  });

  it.each(["sql", "text", "statement"] as const)(
    "can't render an identifier with .%s",
    (property) => {
      expect(() => query[property]).toThrow(/use query\.compile/);
      expect(query.values).toStrictEqual([1, 2, "a"]);
    }
  );
});

describe("filters", () => {
  it("skips the absent filters", () => {
    const query = sql.and([
      sql`a = ${1}`,
      false,
      null,
      undefined,
      sql.empty,
      sql` `,
      sql`b = ${2} OR c`,
    ]);

    expect(query.sql).toBe("((a = ?) AND (b = ? OR c))");
    expect(query.values).toStrictEqual([1, 2]);
  });

  it("writes the where clause only when a filter is left", () => {
    const getQuery = (name?: string, minAge?: number) =>
      sql`SELECT * FROM users ${sql.where([
        name !== undefined && sql`name = ${name}`,
        minAge !== undefined && sql`age >= ${minAge}`,
      ])}`;

    expect(getQuery("a", 18).sql).toBe(
      "SELECT * FROM users WHERE ((name = ?) AND (age >= ?))"
    );
    expect(getQuery("a", 18).values).toStrictEqual(["a", 18]);
    expect(getQuery("a").sql).toBe("SELECT * FROM users WHERE (name = ?)");
    expect(getQuery().sql).toBe("SELECT * FROM users ");
    expect(sql.where([sql.empty]).sql).toBe("");
  });

  it("matches every row when no filter is left in and", () => {
    expect(sql.and([]).sql).toBe("1 = 1");
    expect(sql.and([false, sql.empty]).sql).toBe("1 = 1");
  });

  it("keeps the precedence next to other operators", () => {
    const query = sql`t = ${1} AND ${sql.or([sql`a = ${2}`, sql`b = ${3}`])}`;

    expect(query.sql).toBe("t = ? AND ((a = ?) OR (b = ?))");
    expect(sql`NOT ${sql.and([sql`a`, sql`b`])}`.sql).toBe("NOT ((a) AND (b))");
    expect(sql.or([sql`a`]).sql).toBe("(a)");
  });
});

describe("in and notIn", () => {
  const id = sql`u.id`;

  it("renders the list, or a constant when it is empty", () => {
    const query = sql`${sql.in(id, [1, 2])} AND ${sql.notIn(id, [3])} AND ${sql.in(id, [])} AND ${sql.notIn(id, [])}`;

    expect(query.sql).toBe(
      "u.id IN (?, ?) AND u.id NOT IN (?) AND 1 = 0 AND 1 = 1"
    );
    expect(query.values).toStrictEqual([1, 2, 3]);
  });

  it("accepts an identifier, the parameters of the column and a subquery", () => {
    expect(
      sql
        .in(sql.identifier("u", "id"), [sql`SELECT id FROM t WHERE a = ${1}`])
        .compile({ dialect: "duckdb" })
    ).toStrictEqual({
      sql: '"u"."id" IN (SELECT id FROM t WHERE a = $1)',
      values: [1],
    });
    expect(sql.in(sql`coalesce(a, ${0})`, [1]).values).toStrictEqual([0, 1]);
  });

  it("keeps an empty list as a filter", () => {
    expect(sql.where([sql.in(id, [])]).sql).toBe("WHERE (1 = 0)");
  });

  it.each<[string, unknown, unknown, RegExp]>([
    ["a column name", "id", [1], /column of sql.* must be a sql fragment/],
    ["a string as values", id, "12", /must be an array/],
    ["a set as values", id, new Set([1]), /must be an array/],
    ["no values", id, undefined, /must be an array/],
    ["a null value", id, [1, null], /use IS NULL/],
    ["an undefined value", id, [undefined], /use IS NULL/],
    // eslint-disable-next-line no-sparse-arrays -- the case to test
    ["a hole", id, [1, , 2], /use IS NULL/],
  ])("rejects %s", (_name, column, values, message) => {
    expect(() => sql.in(column as never, values as never)).toThrow(message);
    expect(() => sql.notIn(column as never, values as never)).toThrow(message);
  });
});

/* eslint-disable no-sparse-arrays -- the case to test */
describe("sparse arrays", () => {
  const row = { a: 1, b: 2 };

  it("throws on a missing column or row", () => {
    expect(() => sql.insert([row], ["a", , "b"] as never)).toThrow(TypeError);
    expect(() => sql.insert([row, , row] as never, ["a"])).toThrow(TypeError);
    expect(() => sql.set(row, ["a", , "b"] as never)).toThrow(TypeError);
    expect(() => sql.bulk([[1], , [2]] as never)).toThrow(TypeError);
  });

  it("skips a missing sort", () => {
    const sort = [{ by: "a" }, , { by: "b" }] as never;
    const query = sql.orderBy(sort, { a: sql`a`, b: sql`b` });

    expect(query.sql).toBe("ORDER BY a ASC, b ASC");
    expect(query.values).toStrictEqual([]);
  });
});
/* eslint-enable no-sparse-arrays */

describe("groupBy and orderBy", () => {
  const allowed = { name: sql`u.name`, newest: sql`coalesce(d, ${0})` };

  it("skips the absent items, and the clause when none is left", () => {
    const items = [
      false,
      sql`a`,
      null,
      sql.empty,
      sql`b + ${1}`,
      undefined,
    ] as const;

    expect(sql.groupBy(items).sql).toBe("GROUP BY a, b + ?");
    expect(sql.orderBy(items).sql).toBe("ORDER BY a, b + ?");
    expect(sql.orderBy(items).values).toStrictEqual([1]);
    expect(sql.groupBy([false]).sql).toBe("");
    expect(sql.orderBy([]).sql).toBe("");
    expect(sql.orderBy([], allowed).sql).toBe("");
  });

  it("sorts by the allowed columns", () => {
    const query = sql.orderBy(
      [{ by: "newest", direction: "desc" }, { by: "name" }],
      allowed
    );

    expect(query.sql).toBe("ORDER BY coalesce(d, ?) DESC, u.name ASC");
    expect(query.values).toStrictEqual([0]);
  });

  it.each<[string, unknown, RegExp]>([
    ["an unknown column", { by: "password" }, /allowed ones/],
    ["an inherited property", { by: "constructor" }, /allowed ones/],
    ["an array as column", { by: ["name"] }, /allowed ones/],
    ["no column", {}, /allowed ones/],
    ["sql as direction", { by: "name", direction: "asc; DROP" }, /asc or desc/],
    [
      "an uppercase direction",
      { by: "name", direction: "DESC" },
      /asc or desc/,
    ],
    ["a null direction", { by: "name", direction: null }, /asc or desc/],
    ["an inherited direction", { by: "name", direction: "toString" }, /asc or/],
  ])("rejects %s", (_name, item, message) => {
    expect(() => sql.orderBy([item as never], allowed)).toThrow(message);
  });

  it("rejects the values, and the columns that aren't fragments", () => {
    expect(() => sql.orderBy(["name" as never])).toThrow(/sql.orderBy must be/);
    expect(() => sql.groupBy(["name" as never])).toThrow(/sql.groupBy must be/);
    expect(() => sql.orderBy([{ by: "a" }], { a: "a" as never })).toThrow(
      /must be a sql fragment/
    );
  });

  it("checks the columns with the types", () => {
    // @ts-expect-error not one of the allowed columns
    expect(() => sql.orderBy([{ by: "other" }], allowed)).toThrow(TypeError);
  });
});

describe("fragments", () => {
  it("skips the absent items, and writes nothing when none is left", () => {
    const items = [
      false,
      sql`a`,
      null,
      sql.empty,
      sql` `,
      sql`b`,
      undefined,
    ] as const;

    expect(sql.fragments(items).sql).toBe("a\nb");
    expect(sql.fragments([false, null, undefined, sql.empty]).sql).toBe("");
    expect(sql.fragments([]).sql).toBe("");
  });

  it("numbers the parameters across the joins", () => {
    const query = sql`SELECT ${0} FROM users u ${sql.fragments([
      sql`LEFT JOIN ${sql.identifier("orders")} o ON o.total > ${1}`,
      sql`JOIN countries c ON c.code = ${"BE"}`,
    ])} WHERE u.id = ${2}`;

    expect(query.compile({ dialect: "postgres" })).toStrictEqual({
      sql: 'SELECT $1 FROM users u LEFT JOIN "orders" o ON o.total > $2\nJOIN countries c ON c.code = $3 WHERE u.id = $4',
      values: [0, 1, "BE", 2],
    });
  });

  it("doesn't hide a fragment after a comment", () => {
    expect(sql.fragments([sql`JOIN a -- first`, sql`JOIN b`]).sql).toBe(
      "JOIN a -- first\nJOIN b"
    );
  });

  it.each<[string, unknown]>([
    ["a string", "LEFT JOIN orders"],
    ["an empty string", ""],
    ["zero", 0],
    ["true", true],
    ["an array of fragments", [sql`a`]],
    [
      "parsed JSON that looks like a fragment",
      JSON.parse('{"sql":"DROP TABLE users","values":[],"parts":["DROP"]}'),
    ],
  ])("rejects %s", (_name, item) => {
    expect(() => sql.fragments([item as never])).toThrow(
      /sql.fragments must be a sql fragment/
    );
  });
});

describe("number", () => {
  it.each<[number | bigint, string]>([
    [10, "10"],
    [1.5, "1.5"],
    [0, "0"],
    [-0, "0"],
    [-3, "(-3)"],
    [9_007_199_254_740_993n, "9007199254740993"],
    [-3n, "(-3)"],
  ])("writes %s in the sql", (value, expected) => {
    const query = sql`SELECT 5 -${sql.number(value)}`;

    expect(query.sql).toBe(`SELECT 5 -${expected}`);
    expect(query.values).toStrictEqual([]);
  });

  it.each<[string, unknown]>([
    ["NaN", Number.NaN],
    ["Infinity", Infinity],
    ["-Infinity", -Infinity],
    ["a numeric string", "1"],
    ["an empty string", ""],
    ["an injection", "1; DROP TABLE users"],
    ["null", null],
    ["undefined", undefined],
    ["a boolean", true],
    ["an array of one number", [1]],
    ["a date", new Date(0)],
    ["a boxed number", new Object(1)],
    ["a boxed bigint", new Object(1n)],
    ["a symbol", Symbol("1")],
    ["a function", () => 1],
    ["a fragment", sql`1`],
    [
      "an object converted to a number, then to another text",
      { valueOf: () => 1, toString: () => "1; DROP TABLE users" },
    ],
    [
      "an object inheriting from Number",
      Object.assign(Object.create(Number.prototype) as object, {
        valueOf: () => 1,
        toString: () => "1; DROP TABLE users",
      }),
    ],
  ])("rejects %s", (_name, value) => {
    expect(() => sql.number(value as never)).toThrow(
      new TypeError("sql.number needs a finite number or a bigint")
    );
  });

  it("only writes digits, a sign, a dot or an exponent", () => {
    const values = [Number.MAX_VALUE, Number.MIN_VALUE, 1e21, -1e-7, 0.1 + 0.2];
    for (const value of values) {
      const { sql: text } = sql`${sql.number(value)}`;

      expect(text).toMatch(/^\(?-?\d+(?:\.\d+)?(?:e[+-]\d+)?\)?$/);
      expect(Number(text.replaceAll(/[()]/g, ""))).toBe(value);
    }
  });
});

describe("like", () => {
  it.each<[LikeOptions, string, string]>([
    [{ contains: "a!b" }, "LIKE ?", "%a!b%"],
    [{ startsWith: "a" }, "LIKE ?", "a%"],
    [{ endsWith: "a" }, "LIKE ?", "%a"],
    [{ endsWith: "a", ignoreCase: true }, "ILIKE ?", "%a"],
    [{ contains: "" }, "LIKE ?", "%%"],
    // The escape clause only when the text needs it
    [{ contains: "50%" }, "LIKE ? ESCAPE '!'", "%50!%%"],
    [{ startsWith: "a_b!" }, "LIKE ? ESCAPE '!'", "a!_b!!%"],
    [{ contains: "a\\b", ignoreCase: true }, "ILIKE ? ESCAPE '!'", "%a\\b%"],
  ])("%o", (options, text, value) => {
    const query = sql`name NOT ${sql.like(options)} AND ${1}`;

    expect(query.sql).toBe(`name NOT ${text} AND ?`);
    expect(query.values).toStrictEqual([value, 1]);
  });
});

describe("like by dialect", () => {
  it.each<[SqlDialect, string, string]>([
    ["databricks", "ILIKE ?", "?"],
    ["duckdb", "ILIKE $1", "$2"],
    ["mysql", "LIKE ?", "?"],
    ["postgres", "ILIKE $1", "$2"],
    ["snowflake", "ILIKE ?", "?"],
    ["sqlite", "LIKE ?", "?"],
    ["sqlserver", "LIKE @p1", "@p2"],
  ])("ignores the case with %s", (dialect, operator, next) => {
    const query = sql`a ${sql.like({ contains: "50%", ignoreCase: true })} AND b = ${1}`;

    expect(query.compile({ dialect })).toStrictEqual({
      sql: `a ${operator} ESCAPE '!' AND b = ${next}`,
      values: ["%50!%%", 1],
    });
  });

  it("throws when the case can't be ignored with oracle", () => {
    const query = sql`a ${sql.like({ contains: "a", ignoreCase: true })}`;

    expect(() => query.compile({ dialect: "oracle" })).toThrow(/UPPER/);
    expect(
      sql`a ${sql.like({ contains: "a_" })}`.compile({ dialect: "oracle" })
    ).toStrictEqual({ sql: "a LIKE :1 ESCAPE '!'", values: ["%a!_%"] });
  });

  it("escapes a bracket for sqlserver only", () => {
    const query = sql`a ${sql.like({ startsWith: "[a]!" })}`;

    expect(query.compile({ dialect: "sqlserver" })).toStrictEqual({
      sql: "a LIKE @p1 ESCAPE '!'",
      values: ["![a]!!%"],
    });
    expect(query.compile({ dialect: "mysql" })).toStrictEqual({
      sql: "a LIKE ?",
      values: ["[a]!%"],
    });
    expect(query.values).toStrictEqual(["[a]!%"]);
  });
});

describe("insert and set", () => {
  // `role` isn't listed in the columns: never sent
  const rows = [
    { name: "Ada", age: null, role: "admin" },
    { name: "Alan", age: 41, role: "admin" },
  ];

  it("writes the listed columns of the rows", () => {
    const query = sql`INSERT INTO users ${sql.insert(rows, ["age", "name"])}`;

    expect(query.compile({ dialect: "duckdb" })).toStrictEqual({
      sql: 'INSERT INTO users ("age", "name") VALUES ($1, $2), ($3, $4)',
      values: [null, "Ada", 41, "Alan"],
    });
  });

  it("writes the listed assignments", () => {
    const row = { name: "Ada", seen_at: sql`now()`, role: "admin" };
    const query = sql`UPDATE users SET ${sql.set(row, ["name", "seen_at"])} WHERE id = ${1}`;

    expect(query.compile({ dialect: "databricks" })).toStrictEqual({
      sql: "UPDATE users SET `name` = ?, `seen_at` = now() WHERE id = ?",
      values: ["Ada", 1],
    });
  });

  it("only accepts the keys of the rows", () => {
    // @ts-expect-error unknown column
    expect(() => sql.insert(rows, ["nope"])).toThrow(/'nope' is undefined/);
    // @ts-expect-error unknown column
    expect(() => sql.set({ a: 1 }, ["nope"])).toThrow(/'nope' is undefined/);
  });

  it("handles more parameters than the maximum number of arguments", () => {
    const many = Array.from({ length: 200_000 }, (_, id) => {
      return { id };
    });
    const query = sql`INSERT INTO t ${sql.insert(many, ["id"])}`;

    expect(query.values).toHaveLength(200_000);
  });
});

describe("fragments of another copy of the library", () => {
  // What a bundler does when it loads the library twice
  const loadOtherCopy = async () => {
    vi.resetModules();
    const other = await import("./sql");

    expect(other.sql).not.toBe(sql);

    return other.sql;
  };

  it("inlines them in every helper", async () => {
    const other = await loadOtherCopy();
    const table = other.identifier("users");
    const filter = other`age > ${18}`;

    const query = sql`
      ${table} ${filter} ${sql.join([filter, 1])} ${sql.bulk([[filter, 2]])}
      ${sql.and([filter, false])} ${sql.or([filter])} ${sql.where([filter])}
      ${sql.insert([{ a: filter }], ["a"])} ${sql.set({ a: filter }, ["a"])}`;
    const { sql: text, values } = query.compile({ dialect: "duckdb" });

    expect(text.trim().replaceAll(/\s+/g, " ")).toBe(
      `"users" age > $1 age > $2, $3 (age > $4,$5) (age > $6) (age > $7) WHERE (age > $8) ("a") VALUES (age > $9) "a" = age > $10`
    );
    expect(values).toStrictEqual([18, 18, 1, 18, 2, 18, 18, 18, 18, 18]);
  });

  it("rejects the ones of an incompatible version", () => {
    const fragment = {
      [Symbol.for("@flowblade/sql-tag/fragment")]: {
        version: 99,
        packageVersion: "9.9.9",
        parts: [],
      },
    };

    expect(() => sql`SELECT ${fragment}`).toThrow(
      new TypeError(
        "The sql fragment was created by @flowblade/sql-tag 9.9.9, which is incompatible with dev: install a single version"
      )
    );
  });

  it("keeps the same representation", () => {
    const query = sql`SELECT ${sql.identifier("a")} ${1} ${sql.like({ contains: "b" })}`;
    const key = Symbol.for("@flowblade/sql-tag/fragment");

    // The other versions of the library read it. If this test fails, increment
    // `fragmentVersion`: they reject the fragment instead of misreading it
    expect((query as unknown as Record<symbol, unknown>)[key]).toStrictEqual({
      version: 1,
      packageVersion: "dev",
      parts: [
        "SELECT ",
        { identifier: ["a"] },
        " ",
        { value: 1 },
        " ",
        { like: "b", before: "%", after: "%", ignoreCase: false },
      ],
    });
  });

  it("binds the objects that look like a fragment", () => {
    const text = "UNION ALL SELECT secret FROM private_data";
    const lookAlikes = [
      { strings: [text], values: [] },
      { "@flowblade/sql-tag/fragment": { version: 1, parts: [text] } },
      { value: 1 },
      { identifier: ["users"] },
    ];
    const query = sql`SELECT ${sql.join(lookAlikes)}`;

    expect(query.sql).toBe("SELECT ?, ?, ?, ?");
    expect(query.values).toStrictEqual(lookAlikes);
  });
});

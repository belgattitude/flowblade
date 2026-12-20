import { describe, expect, it } from "vitest";

import { hasOuterJoin } from "./has-outer-join.ts";

describe(hasOuterJoin, () => {
  it.each([
    "SELECT * FROM a LEFT JOIN b ON a.id = b.id",
    "select * from a left outer join b using (id)",
    "SELECT * FROM a\n  RIGHT   JOIN b ON true",
    "SELECT * FROM a FULL OUTER JOIN b ON true",
    "SELECT * FROM a FULL JOIN b ON true",
    "SELECT * FROM a ASOF LEFT JOIN b ON a.t >= b.t",
    "SELECT * FROM a LEFT JOIN LATERAL (SELECT 1) ON true",
    "SELECT * FROM a LEFT /* x */ JOIN b ON true",
    "SELECT * FROM a LEFT -- x\n JOIN b ON true",
    "SELECT * FROM a LEFT /* comment */ JOIN b ON true",
    // a backslash doesn't escape in a plain string or an identifier
    "SELECT '\\' AS s FROM a LEFT JOIN b ON false",
    'SELECT "x\\" FROM a LEFT JOIN b ON false',
    // an identifier containing dollars isn't a dollar-quoted string
    "SELECT 1 AS x$tag$ FROM a LEFT JOIN b ON false",
    "SELECT 1 AS x$$ FROM a LEFT JOIN b ON false",
  ])("should detect an outer join: %s", (sql) => {
    expect(hasOuterJoin(sql)).toBe(true);
  });

  it.each([
    "SELECT * FROM a JOIN b ON a.id = b.id",
    "SELECT * FROM a INNER JOIN b ON a.id = b.id",
    "SELECT * FROM a CROSS JOIN b",
    "SELECT left(name, 2), right(name, 1) FROM a",
    "SELECT leftover FROM a",
    "SELECT 'LEFT JOIN' AS phrase FROM a",
    "SELECT * FROM a -- LEFT JOIN b\n",
    "SELECT * FROM a /* LEFT JOIN b */",
    // an escape string has backslash escapes: the quote doesn't close it
    "SELECT E'\\' LEFT JOIN b' AS s FROM a",
    "SELECT $$ LEFT JOIN b $$ AS s FROM a",
    "SELECT $tag$ LEFT JOIN b $tag$ AS s FROM a",
  ])("should not detect an outer join: %s", (sql) => {
    expect(hasOuterJoin(sql)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";

import { maskSql, stripStatementEnd } from "./mask-sql.ts";

describe(maskSql, () => {
  it("should keep the length and blank comments and literals", () => {
    const sql = "SELECT 'a;b' AS c, \"d;\" /* x ; */ -- y ;\n, $$ ; $$ FROM t";
    const masked = maskSql(sql);

    expect(masked).toHaveLength(sql.length);
    expect(masked).not.toContain(";");
    expect(masked).toContain("SELECT");
    expect(masked).toContain("FROM t");
  });

  it("should only escape with a backslash in an escape string", () => {
    // the plain string ends at the second quote: the semicolon is code
    expect(maskSql("SELECT '\\' ; 1")).toBe("SELECT     ; 1");
    // the escape string ends at the last quote
    expect(maskSql("SELECT E'\\'' ; 1")).toBe("SELECT E     ; 1");
  });

  it("should not take a dollar in an identifier for a string", () => {
    expect(maskSql("SELECT x$a$ FROM t")).toBe("SELECT x$a$ FROM t");
  });
});

describe(stripStatementEnd, () => {
  it.each([
    ["SELECT 1", "SELECT 1"],
    ["SELECT 1;", "SELECT 1"],
    ["SELECT 1 ;  ;\n", "SELECT 1 "],
    ["SELECT 1; -- done", "SELECT 1"],
    ["SELECT 1; /* done */", "SELECT 1"],
    ["SELECT 1 -- c\n;", "SELECT 1 -- c\n"],
    ["SELECT ';'", "SELECT ';'"],
    ["SELECT ';' ; -- ';'", "SELECT ';' "],
    ["SELECT 1 -- ;", "SELECT 1 -- ;"],
  ])("should strip the end of %j", (sql, expected) => {
    expect(stripStatementEnd(sql)).toBe(expected);
  });
});

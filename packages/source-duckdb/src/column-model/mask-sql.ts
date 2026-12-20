/**
 * The SQL with its comments, string literals and quoted identifiers replaced
 * by spaces, so the length and the positions are kept: what is left is the
 * code. Handles `--` and nested block comments, doubled quotes, backslash
 * escapes of the escape strings (`E'...'`) and dollar-quoted strings.
 *
 * It's not a SQL parser, only enough to look for keywords or a statement
 * terminator outside the literals.
 *
 * @example
 * ```typescript
 * maskSql("SELECT 'a;b' AS c; -- end"); // "SELECT       AS c;      "
 * ```
 *
 * @internal
 */
export const maskSql = (sql: string): string => {
  // UTF-16 units, like the indexes of the string
  const out = sql.split("");
  const blank = (from: number, to: number) => {
    for (let i = from; i < Math.min(to, sql.length); i++) {
      out[i] = " ";
    }
  };
  let index = 0;
  while (index < sql.length) {
    const current = sql[index];
    const next = sql[index + 1];
    const start = index;
    if (current === "-" && next === "-") {
      index += 2;
      while (index < sql.length && sql[index] !== "\n" && sql[index] !== "\r") {
        index++;
      }
      blank(start, index);
      continue;
    }
    if (current === "/" && next === "*") {
      index += 2;
      let depth = 1;
      while (index < sql.length && depth > 0) {
        if (sql[index] === "/" && sql[index + 1] === "*") {
          depth++;
          index += 2;
        } else if (sql[index] === "*" && sql[index + 1] === "/") {
          depth--;
          index += 2;
        } else {
          index++;
        }
      }
      blank(start, index);
      continue;
    }
    if (current === "'" || current === '"' || current === "`") {
      const quote = current;
      // only the escape strings (E'...') have backslash escapes
      const backslashEscapes =
        quote === "'" &&
        /^e$/i.test(sql[index - 1] ?? "") &&
        !/[\w$]/.test(sql[index - 2] ?? "");
      index++;
      while (index < sql.length) {
        if (backslashEscapes && sql[index] === "\\") {
          index += 2;
        } else if (sql[index] === quote && sql[index + 1] === quote) {
          index += 2;
        } else if (sql[index] === quote) {
          index++;
          break;
        } else {
          index++;
        }
      }
      blank(start, index);
      continue;
    }
    // not inside an identifier (ie: x$tag$)
    if (current === "$" && !/[\w$]/.test(sql[index - 1] ?? "")) {
      const delimiter = /^\$(?:[a-z_][a-z\d_]*)?\$/i.exec(
        sql.slice(index)
      )?.[0];
      if (delimiter !== undefined) {
        const closingIndex = sql.indexOf(delimiter, index + delimiter.length);
        index =
          closingIndex === -1 ? sql.length : closingIndex + delimiter.length;
        blank(start, index);
        continue;
      }
    }
    index++;
  }
  return out.join("");
};

/**
 * The SQL of a single statement without its terminating semicolons and what
 * follows them (spaces and comments), ie: to wrap it in a subquery. Comments
 * before the terminator are kept.
 *
 * @example
 * ```typescript
 * stripStatementEnd("SELECT 1; -- done"); // "SELECT 1"
 * stripStatementEnd("SELECT ';'"); // "SELECT ';'"
 * ```
 *
 * @internal
 */
export const stripStatementEnd = (sql: string): string => {
  const code = maskSql(sql);
  let end = code.length;
  for (;;) {
    const terminator = code.lastIndexOf(";", end - 1);
    if (terminator === -1 || code.slice(terminator + 1, end).trim() !== "") {
      break;
    }
    end = terminator;
  }
  return sql.slice(0, end);
};

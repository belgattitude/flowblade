const outerJoinPattern =
  /\b(?:left|right|full)(?:\s+outer)?\s+join\b|\basof\s+(?:left|right|full)\b/i;

const sqlCode = (sql: string): string => {
  let code = "";
  let index = 0;
  while (index < sql.length) {
    const current = sql[index];
    const next = sql[index + 1];
    if (current === "-" && next === "-") {
      code += " ";
      index += 2;
      while (index < sql.length && sql[index] !== "\n" && sql[index] !== "\r") {
        index++;
      }
      continue;
    }
    if (current === "/" && next === "*") {
      code += " ";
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
      continue;
    }
    if (current === "'" || current === '"' || current === "`") {
      const quote = current;
      // only the escape strings (E'...') have backslash escapes
      const backslashEscapes =
        quote === "'" &&
        /^e$/i.test(sql[index - 1] ?? "") &&
        !/[\w$]/.test(sql[index - 2] ?? "");
      code += " ";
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
      continue;
    }
    // not inside an identifier (ie: x$tag$)
    if (current === "$" && !/[\w$]/.test(sql[index - 1] ?? "")) {
      const delimiter = /^\$(?:[a-z_][a-z\d_]*)?\$/i.exec(
        sql.slice(index)
      )?.[0];
      if (delimiter !== undefined) {
        const closingIndex = sql.indexOf(delimiter, index + delimiter.length);
        code += " ";
        index =
          closingIndex === -1 ? sql.length : closingIndex + delimiter.length;
        continue;
      }
    }
    code += current;
    index++;
  }
  return code;
};

/**
 * Whether a SQL query has an outer join (LEFT, RIGHT, FULL, ASOF LEFT...).
 *
 * `DESCRIBE` reports the columns of the nullable side of an outer join as
 * NOT NULL when the source columns are, so the nullability of the columns
 * can't be trusted for such a query. Comments and literals are ignored.
 *
 * @internal
 */
export const hasOuterJoin = (sql: string): boolean =>
  outerJoinPattern.test(sqlCode(sql));

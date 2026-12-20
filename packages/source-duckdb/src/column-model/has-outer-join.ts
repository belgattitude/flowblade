import { maskSql } from "./mask-sql.ts";

const outerJoinPattern =
  /\b(?:left|right|full)(?:\s+outer)?\s+join\b|\basof\s+(?:left|right|full)\b/i;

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
  outerJoinPattern.test(maskSql(sql));

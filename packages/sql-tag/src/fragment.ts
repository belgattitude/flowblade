import type { CompiledSql, CompileOptions, SqlDialect, SqlTag } from "./types";

/**
 * Part of a query: SQL text, a parameter or an identifier. Nothing is rendered
 * before the query is compiled.
 */
export type SqlPart =
  | string
  | { readonly value: unknown }
  | { readonly identifier: readonly string[] }
  | LikePart;

/**
 * Operator and parameter of `sql.like`: both depend on the dialect.
 */
type LikePart = {
  /** The text to search, not escaped. */
  readonly like: string;
  readonly before: "%" | "";
  readonly after: "%" | "";
  readonly ignoreCase: boolean;
};

/**
 * Marks the fragments. A bundler can load the library several times, and
 * `instanceof` doesn't recognize the fragments of another copy: they would be
 * bound as parameters. The symbol is the same in every copy, and parsed JSON
 * can't contain it: user input can't pass for a fragment.
 */
const fragmentKey = Symbol.for("@flowblade/sql-tag/fragment");

/** Version of the representation, to change if `SqlPart` does. */
const fragmentVersion = 1;

/** Version of the package, replaced at build time (see tsdown.config.ts). */
declare const __FLOWBLADE_SQL_TAG_VERSION__: string | undefined;

/** Only for the error messages: `fragmentVersion` tells what is compatible. */
const packageVersion =
  typeof __FLOWBLADE_SQL_TAG_VERSION__ === "string"
    ? __FLOWBLADE_SQL_TAG_VERSION__
    : "dev";

type FragmentData = {
  readonly version: number;
  readonly packageVersion: string;
  readonly parts: readonly SqlPart[];
};

type Dialect = {
  /** Prefix of the numbered placeholders, null for `?`. */
  readonly prefix: string | null;
  /** Opening and closing quotes of an identifier, null when unknown. */
  readonly quotes: readonly [string, string] | null;
  /** Operator of a case-insensitive LIKE, null when there isn't any. */
  readonly ilike: "ILIKE" | "LIKE" | null;
  /** Whether `[` is a wildcard of LIKE. */
  readonly hasBracketWildcard: boolean;
};

const createDialect = (
  prefix: Dialect["prefix"],
  quotes: Dialect["quotes"] = ['"', '"'],
  ilike: Dialect["ilike"] = "ILIKE",
  hasBracketWildcard = false
): Dialect => {
  return { prefix, quotes, ilike, hasBracketWildcard };
};

const dialects: Record<SqlDialect, Dialect> = {
  databricks: createDialect(null, ["`", "`"]),
  duckdb: createDialect("$"),
  // LIKE: the collation decides, the default one ignores the case
  mysql: createDialect(null, ["`", "`"], "LIKE"),
  oracle: createDialect(":", undefined, null),
  postgres: createDialect("$"),
  snowflake: createDialect(null),
  sqlite: createDialect(null, undefined, "LIKE"),
  sqlserver: createDialect("@p", ["[", "]"], "LIKE", true),
};

/** Without the quotes: `sql`, `text` and `statement` don't know the database. */
const legacy = {
  sql: createDialect(null, null),
  text: createDialect("$", null),
  statement: createDialect(":", null),
};

const render = (
  parts: readonly SqlPart[],
  { prefix, quotes, ilike, hasBracketWildcard }: Dialect
): CompiledSql => {
  let sql = "";
  const values: unknown[] = [];
  const addValue = (value: unknown): void => {
    values.push(value);
    sql += prefix === null ? "?" : prefix + values.length;
  };
  for (const part of parts) {
    if (typeof part === "string") {
      sql += part;
    } else if ("value" in part) {
      addValue(part.value);
    } else if ("like" in part) {
      const { like, before, after, ignoreCase } = part;
      if (ignoreCase && ilike === null) {
        throw new Error(
          "The dialect has no case-insensitive LIKE: compare UPPER(column) with an uppercase text"
        );
      }
      // Not always escaped: DuckDB is several times slower with ESCAPE. The
      // backslash is the default escape of Postgres, MySQL and Databricks.
      const needsEscape = (hasBracketWildcard ? /[%\\_[]/ : /[%\\_]/).test(
        like
      );
      sql += ignoreCase ? `${ilike} ` : "LIKE ";
      addValue(
        before +
          (needsEscape
            ? like.replaceAll(hasBracketWildcard ? /[!%[_]/g : /[!%_]/g, "!$&")
            : like) +
          after
      );
      if (needsEscape) {
        sql += " ESCAPE '!'";
      }
    } else {
      if (quotes === null) {
        throw new Error(
          "The quotes of an identifier depend on the database, use query.compile({ dialect })"
        );
      }
      const [open, close] = quotes;
      sql += part.identifier
        .map((name) => open + name.replaceAll(close, close + close) + close)
        .join(".");
    }
  }
  return { sql, values };
};

class Fragment {
  // declare: the browser build adds large helpers for a class field
  declare readonly [fragmentKey]: FragmentData;

  constructor(parts: readonly SqlPart[]) {
    this[fragmentKey] = { version: fragmentVersion, packageVersion, parts };
  }

  get sql(): string {
    return render(this[fragmentKey].parts, legacy.sql).sql;
  }

  get text(): string {
    return render(this[fragmentKey].parts, legacy.text).sql;
  }

  get statement(): string {
    return render(this[fragmentKey].parts, legacy.statement).sql;
  }

  get values(): unknown[] {
    // Any dialect with quotes: an identifier has no value
    return render(this[fragmentKey].parts, dialects.duckdb).values;
  }

  compile({ dialect }: CompileOptions): CompiledSql {
    if (!Object.hasOwn(dialects, dialect)) {
      throw new TypeError(`Unsupported sql dialect '${dialect}'`);
    }
    return render(this[fragmentKey].parts, dialects[dialect]);
  }
}

export const createFragment = <T>(parts: readonly SqlPart[]): SqlTag<T> =>
  new Fragment(parts) as unknown as SqlTag<T>;

/**
 * Parts of a fragment, created by this copy of the library or another one.
 * Null when the value isn't a fragment.
 *
 * @throws {TypeError} If the fragment comes from an incompatible version.
 */
export const getFragmentParts = (value: unknown): readonly SqlPart[] | null => {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const data = (value as { [fragmentKey]?: FragmentData })[fragmentKey];
  if (data === undefined) {
    return null;
  }
  if (data.version !== fragmentVersion) {
    throw new TypeError(
      `The sql fragment was created by @flowblade/sql-tag ${data.packageVersion}, which is incompatible with ${packageVersion}: install a single version`
    );
  }
  return data.parts;
};

/**
 * Append an interpolated value: the parts of a fragment, or a parameter.
 *
 * @throws {TypeError} If the value is a function, a symbol or an array of fragments.
 */
export const appendValue = (parts: SqlPart[], value: unknown): void => {
  const nested = getFragmentParts(value);
  if (nested !== null) {
    // Not a spread: a bulk insert can exceed the maximum number of arguments
    for (const part of nested) {
      parts.push(part);
    }
    return;
  }
  if (typeof value === "function" || typeof value === "symbol") {
    throw new TypeError(`A ${typeof value} can't be a sql parameter`);
  }
  if (
    Array.isArray(value) &&
    value.some((item) => getFragmentParts(item) !== null)
  ) {
    throw new TypeError(
      "An array of sql fragments can't be a sql parameter, use sql.join(fragments)"
    );
  }
  parts.push({ value });
};

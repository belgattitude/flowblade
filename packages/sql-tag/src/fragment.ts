import { hashText } from "./hash";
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
  /** Opening and closing quotes of an identifier. */
  readonly quotes: readonly [string, string];
  /** Operator of a case-insensitive LIKE, null when there isn't any. */
  readonly ilike: "ILIKE" | "LIKE" | null;
  /** Whether `[` is a wildcard of LIKE. */
  readonly hasBracketWildcard?: boolean;
};

const dialects: Record<SqlDialect, Dialect> = {
  databricks: { prefix: null, quotes: ["`", "`"], ilike: "ILIKE" },
  duckdb: { prefix: "$", quotes: ['"', '"'], ilike: "ILIKE" },
  // LIKE: the collation decides, the default one ignores the case
  mysql: { prefix: null, quotes: ["`", "`"], ilike: "LIKE" },
  oracle: { prefix: ":", quotes: ['"', '"'], ilike: null },
  postgres: { prefix: "$", quotes: ['"', '"'], ilike: "ILIKE" },
  snowflake: { prefix: null, quotes: ['"', '"'], ilike: "ILIKE" },
  sqlite: { prefix: null, quotes: ['"', '"'], ilike: "LIKE" },
  sqlserver: {
    prefix: "@p",
    quotes: ["[", "]"],
    ilike: "LIKE",
    hasBracketWildcard: true,
  },
};

/**
 * Whether a LIKE needs an ESCAPE clause. Not always written: DuckDB is several
 * times slower with it. The backslash is the default escape character of
 * Postgres, MySQL and Databricks.
 */
const needsEscape = (text: string, hasBracketWildcard = false): boolean =>
  /[%\\_]/.test(text) || (hasBracketWildcard && text.includes("["));

const getLikePattern = (
  { like, before, after }: LikePart,
  hasBracketWildcard = false
): string => {
  const text = needsEscape(like, hasBracketWildcard)
    ? like.replaceAll(hasBracketWildcard ? /[!%[_]/g : /[!%_]/g, "!$&")
    : like;
  return before + text + after;
};

const render = (
  parts: readonly SqlPart[],
  prefix: string | null,
  dialect?: Pick<Dialect, "quotes" | "ilike" | "hasBracketWildcard">
): string => {
  let text = "";
  let position = 0;
  const addPlaceholder = (): void => {
    position += 1;
    text += prefix === null ? "?" : `${prefix}${position}`;
  };
  for (const part of parts) {
    if (typeof part === "string") {
      text += part;
    } else if ("value" in part) {
      addPlaceholder();
    } else if ("like" in part) {
      const ilike = dialect === undefined ? "ILIKE" : dialect.ilike;
      if (part.ignoreCase && ilike === null) {
        throw new Error(
          "The dialect has no case-insensitive LIKE: compare UPPER(column) with an uppercase text"
        );
      }
      text += part.ignoreCase ? `${ilike} ` : "LIKE ";
      addPlaceholder();
      if (needsEscape(part.like, dialect?.hasBracketWildcard)) {
        text += " ESCAPE '!'";
      }
    } else {
      if (dialect === undefined) {
        throw new Error(
          "The quotes of an identifier depend on the database, use query.compile({ dialect })"
        );
      }
      const [open, close] = dialect.quotes;
      text += part.identifier
        .map((name) => open + name.replaceAll(close, close + close) + close)
        .join(".");
    }
  }
  return text;
};

const getValues = (
  parts: readonly SqlPart[],
  hasBracketWildcard?: boolean
): unknown[] => {
  const values: unknown[] = [];
  for (const part of parts) {
    if (typeof part === "object") {
      if ("value" in part) {
        values.push(part.value);
      } else if ("like" in part) {
        values.push(getLikePattern(part, hasBracketWildcard));
      }
    }
  }
  return values;
};

/**
 * NUL as prefix and quote: a parameter or an identifier differs from the same
 * characters written in the SQL text, for every dialect.
 */
const fingerprintDialect = { quotes: ["\0", "\0"], ilike: "ILIKE" } as const;

class Fragment {
  readonly [fragmentKey]: FragmentData;
  #fingerprint: string | undefined;

  constructor(parts: readonly SqlPart[]) {
    this[fragmentKey] = { version: fragmentVersion, packageVersion, parts };
  }

  get sql(): string {
    return render(this[fragmentKey].parts, null);
  }

  get text(): string {
    return render(this[fragmentKey].parts, "$");
  }

  get statement(): string {
    return render(this[fragmentKey].parts, ":");
  }

  get values(): unknown[] {
    return getValues(this[fragmentKey].parts);
  }

  get fingerprint(): string {
    this.#fingerprint ??= hashText(
      render(this[fragmentKey].parts, "\0", fingerprintDialect)
    );
    return this.#fingerprint;
  }

  compile({ dialect }: CompileOptions): CompiledSql {
    if (!Object.hasOwn(dialects, dialect)) {
      throw new TypeError(`Unsupported sql dialect '${dialect}'`);
    }
    const { parts } = this[fragmentKey];
    const options = dialects[dialect];
    return {
      sql: render(parts, options.prefix, options),
      values: getValues(parts, options.hasBracketWildcard),
    };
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

import { hashText } from "./hash";
import type { CompiledSql, CompileOptions, SqlDialect, SqlTag } from "./types";

/**
 * Part of a query: SQL text, a parameter or an identifier. Nothing is rendered
 * before the query is compiled.
 */
export type SqlPart =
  | string
  | { readonly value: unknown }
  | { readonly identifier: readonly string[] };

/**
 * Marks the fragments. A bundler can load the library several times, and
 * `instanceof` doesn't recognize the fragments of another copy: they would be
 * bound as parameters. The symbol is the same in every copy, and parsed JSON
 * can't contain it: user input can't pass for a fragment.
 */
const fragmentKey = Symbol.for("@flowblade/sql-tag/fragment");

/** Version of the representation, to change if `SqlPart` does. */
const fragmentVersion = 1;

type FragmentData = {
  readonly version: number;
  readonly parts: readonly SqlPart[];
};

/** Prefix of the numbered placeholders (null: `?`) and quote character. */
const dialects: Record<SqlDialect, readonly [string | null, string]> = {
  databricks: [null, "`"],
  duckdb: ["$", '"'],
  postgres: ["$", '"'],
};

const render = (
  parts: readonly SqlPart[],
  prefix: string | null,
  quote?: string
): string => {
  let text = "";
  let position = 0;
  for (const part of parts) {
    if (typeof part === "string") {
      text += part;
    } else if ("value" in part) {
      position += 1;
      text += prefix === null ? "?" : `${prefix}${position}`;
    } else {
      if (quote === undefined) {
        throw new Error(
          "The quotes of an identifier depend on the database, use query.compile({ dialect })"
        );
      }
      text += part.identifier
        .map((name) => quote + name.replaceAll(quote, quote + quote) + quote)
        .join(".");
    }
  }
  return text;
};

class Fragment {
  readonly [fragmentKey]: FragmentData;
  #fingerprint: string | undefined;

  constructor(parts: readonly SqlPart[]) {
    this[fragmentKey] = { version: fragmentVersion, parts };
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
    const values: unknown[] = [];
    for (const part of this[fragmentKey].parts) {
      if (typeof part === "object" && "value" in part) {
        values.push(part.value);
      }
    }
    return values;
  }

  get fingerprint(): string {
    // NUL as prefix and quote: a parameter or an identifier differs from the
    // same characters written in the SQL text, for every dialect
    this.#fingerprint ??= hashText(render(this[fragmentKey].parts, "\0", "\0"));
    return this.#fingerprint;
  }

  compile({ dialect }: CompileOptions): CompiledSql {
    if (!Object.hasOwn(dialects, dialect)) {
      throw new TypeError(`Unsupported sql dialect '${dialect}'`);
    }
    const [prefix, quote] = dialects[dialect];
    return {
      sql: render(this[fragmentKey].parts, prefix, quote),
      values: this.values,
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
      "The sql fragment comes from an incompatible version of @flowblade/sql-tag"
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

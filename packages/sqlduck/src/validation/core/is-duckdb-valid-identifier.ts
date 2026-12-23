import { duckIdentifierNameRegex } from "./base-validators.ts";
import { duckdbReservedKeywordsSet } from "./duck-reserved-keywords.ts";

/**
 * Whether a name is a reserved keyword of DuckDB, whatever its case.
 */
export const isDuckdbReservedKeyword = (name: string): boolean =>
  duckdbReservedKeywordsSet.has(name.toUpperCase());

/**
 * Whether a name only has characters that need no quotes. Enough for a part of
 * a name (ie: a prefix), where a reserved keyword isn't a problem.
 */
export const hasDuckdbIdentifierCharacters = (name: string): boolean =>
  duckIdentifierNameRegex.test(name);

/**
 * Whether a name (table, schema, database) can be used without quotes.
 */
export const isDuckdbValidIdentifier = (identifier: string): boolean =>
  hasDuckdbIdentifierCharacters(identifier) &&
  !isDuckdbReservedKeyword(identifier);

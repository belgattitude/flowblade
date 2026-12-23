import { customAlphabet } from "nanoid/non-secure";

import { Table } from "../objects/table.ts";
import { hasDuckdbIdentifierCharacters } from "../validation/core/is-duckdb-valid-identifier.ts";

type Params = {
  prefix?: string;
  schema?: string;
  database?: string;
  /** Quote the names that need it. */
  quoted?: boolean;
};

/**
 * Create a Table with a random name, optionally prefixed.
 *
 * @throws {Error} when `prefix` has other characters than alphanumeric ones and underscores, or starts with a digit
 */
export const createRandomTable = (params?: Params): Table => {
  const { schema, database, prefix = "", quoted = false } = params ?? {};
  if (prefix !== "" && !hasDuckdbIdentifierCharacters(prefix)) {
    throw new Error(
      "Invalid table prefix. Only alphanumeric characters and underscores are allowed."
    );
  }
  const nanoid = customAlphabet("1234567890abcdefghijklmnopqrstuvw", 15);
  const tableName = [prefix.trim() === "" ? false : prefix, nanoid()]
    .filter(Boolean)
    .join("_");

  return new Table({
    name: tableName,
    schema,
    database,
    quoted,
  });
};

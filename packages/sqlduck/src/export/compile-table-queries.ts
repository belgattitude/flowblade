import type { SqlTag } from "@flowblade/sql-tag";

import type { LoadMode } from "../loader/types.ts";
import type { Table } from "../objects/table.ts";
import { compileExportedQuery } from "./export-format.ts";
import type { ExportColumnSelection } from "./types.ts";

const insertByName = (table: string, query: string): string =>
  `INSERT INTO ${table} BY NAME (${query})`;

/**
 * The statements to run until one returns its row count: a `CREATE TABLE IF NOT
 * EXISTS` returns nothing and doesn't run its query when the table exists.
 */
const statementsByMode = {
  create: (table, query) => [`CREATE TABLE ${table} AS (${query})`],
  createOrReplace: (table, query) => [
    `CREATE OR REPLACE TABLE ${table} AS (${query})`,
  ],
  createIfNotExists: (table, query) => [
    `CREATE TABLE IF NOT EXISTS ${table} AS (${query})`,
    insertByName(table, query),
  ],
  append: (table, query) => [insertByName(table, query)],
} as const satisfies Record<
  LoadMode,
  (table: string, query: string) => string[]
>;

/**
 * @throws {RangeError} when the mode is unknown
 */
export const assertTableMode = (mode: LoadMode): void => {
  if (!Object.hasOwn(statementsByMode, mode)) {
    throw new RangeError(
      `mode must be one of ${Object.keys(statementsByMode).join(", ")}, got '${mode}'`
    );
  }
};

/**
 * Compile the statements writing a query into a table, to run in order until one
 * returns a row: its `Count` is the number of rows written.
 *
 * @throws {Error} when `selectColumns` is empty, or has an empty name
 */
export const compileTableQueries = (
  query: SqlTag<unknown[]>,
  params: {
    table: Table;
    mode: LoadMode;
    selectColumns?: ExportColumnSelection | undefined;
  }
): { text: string; values: unknown[] }[] => {
  const { table, mode, selectColumns } = params;
  const { text, values } = compileExportedQuery(query, selectColumns);
  const statements = statementsByMode[mode](table.getFullName(), text);
  return statements.map((statement) => {
    return { text: statement, values };
  });
};

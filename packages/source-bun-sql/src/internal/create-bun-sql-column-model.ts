import type { QColumnModel } from "@flowblade/core";
import { createDriverColumnModel } from "@flowblade/core/datasource";

import type { BunSqlResult } from "./run-statement.ts";

/** The core reads as many rows to find a value. */
const MAX_ROWS_READ = 1000;

const INT8 = 20;
const INT8_ARRAY = 1016;
const INTERVAL = 1186;
const INTERVAL_ARRAY = 1187;
const NUMERIC_ARRAY = 1231;

/**
 * How the values of a type are delivered, when `pg` doesn't deliver the same
 * ones: it only depends on the type, not on the query (see `runStatement()` for
 * the arrays that Bun reads in another way when the query has values).
 */
const getSampleValue = (type: number, isBigint: boolean): unknown => {
  switch (type) {
    case INT8: {
      return isBigint ? 0n : "0";
    }
    case INT8_ARRAY: {
      return [isBigint ? 0n : "0"];
    }
    case INTERVAL: {
      return "00:00:00";
    }
    case INTERVAL_ARRAY:
    case NUMERIC_ARRAY: {
      return ["0"];
    }
    default: {
      return null;
    }
  }
};

/**
 * The columns of a result of Postgres. Undefined for a write, and on SQLite:
 * Bun doesn't tell them.
 *
 * @internal
 */
export const createBunSqlColumnModel = (
  { rows, columns }: Pick<BunSqlResult, "columns" | "rows">,
  options: {
    /** The `bigint` option of `Bun.sql`. */
    isBigint: boolean;
  }
): QColumnModel | undefined => {
  if (columns === undefined) {
    return undefined;
  }
  return createDriverColumnModel({
    source: {
      database: "postgres",
      columns: columns.map(({ name, type }) => {
        return { name, dataTypeID: type };
      }),
    },
    // the first value of a column tells how it is delivered, and the rows can
    // have none: no row, or null values
    rows: [
      Object.fromEntries(
        columns.map(({ name, type }) => [
          name,
          getSampleValue(type, options.isBigint),
        ])
      ),
      ...rows.slice(0, MAX_ROWS_READ),
    ],
  });
};

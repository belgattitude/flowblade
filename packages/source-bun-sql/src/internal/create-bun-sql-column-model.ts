import type { QColumnModel } from "@flowblade/core";
import { createDriverColumnModel } from "@flowblade/core/datasource";

import type { BunSqlResult } from "./run-statement.ts";

const INT8 = 20;
const INT8_ARRAY = 1016;
const INTERVAL = 1186;
const INTERVAL_ARRAY = 1187;
const NUMERIC_ARRAY = 1231;

/** Values as Bun delivers them, when `pg` doesn't deliver the same ones. */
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
    // the values tell how they are delivered, an empty result has none
    rows:
      rows.length > 0
        ? rows
        : [
            Object.fromEntries(
              columns.map(({ name, type }) => [
                name,
                getSampleValue(type, options.isBigint),
              ])
            ),
          ],
  });
};

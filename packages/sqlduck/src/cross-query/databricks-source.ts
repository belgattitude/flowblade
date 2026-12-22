import type { DatasourceInterface } from "@flowblade/core";
import type { SqlTag } from "@flowblade/sql-tag";
import type * as z from "zod";

import {
  type CrossQueryCacheOptions,
  assertCacheOptions,
} from "./materialization-cache.ts";
import type { CrossQuerySource } from "./types.ts";

/**
 * A `DatabricksDatasource` of `@flowblade/source-databricks-sql`, told from
 * the other datasources by its connection (a Databricks session).
 */
export type DatabricksDatasourceLike = DatasourceInterface & {
  getConnection: () => {
    executeStatement: (...args: never[]) => unknown;
    getInfo: (...args: never[]) => unknown;
  };
};

/**
 * One column per key of the row. A codec has the type of the row as input, ie:
 * `zodCodecs.dateToString` for a `Date`.
 */
type SchemaOfRow<TRow> = z.ZodObject<{
  [K in keyof TRow]-?: z.ZodType<TRow[K]> | z.ZodType<unknown, TRow[K]>;
}>;

/**
 * Bind a Databricks SQL query to the datasource that runs it.
 *
 * The row type given to `sql` is checked against the schema. It can be omitted,
 * the rows then have the type of the schema.
 *
 * @example
 * ```typescript
 * import { DatabricksDatasource, sql } from "@flowblade/source-databricks-sql";
 *
 * const dsDatabricks = new DatabricksDatasource({ connection: session });
 *
 * const sales = databricksSource(dsDatabricks, {
 *   query: sql<{ user_id: number; total: number }>`
 *     SELECT user_id, sum(amount) AS total
 *     FROM main.shop.sales
 *     WHERE country = ${country}
 *     GROUP BY user_id`,
 *   schema: z.strictObject({ user_id: z.int32(), total: z.float64() }),
 * });
 * ```
 *
 * @throws {Error} If the cache options are invalid.
 */
export const databricksSource = <
  TRow,
  TSchema extends SchemaOfRow<NoInfer<TRow>>,
>(
  datasource: DatabricksDatasourceLike,
  params: {
    query: SqlTag<TRow[]>;
    schema: TSchema;
    /**
     * Reuse the materialized table between runs. The `namespace` must identify
     * the workspace and the permissions of the session, and its catalog and
     * schema when the query doesn't qualify the tables.
     */
    cache?: CrossQueryCacheOptions;
    /**
     * Name of the database the query reads, reported in the meta.
     * @default "databricks"
     */
    sourceDatabase?: string;
  }
): CrossQuerySource<z.output<TSchema>> => {
  const { query, schema, cache, sourceDatabase = "databricks" } = params;
  if (cache !== undefined) {
    // fail early on invalid options
    assertCacheOptions(cache);
  }
  return {
    ...(cache === undefined ? {} : { cache }),
    sourceDatabase,
    datasource,
    source: {
      getQuery: () => query,
      getSchema: () => schema,
      compile: () => {
        const { sql, values } = query.compile({ dialect: "databricks" });
        return { sql, parameters: values };
      },
    },
  };
};

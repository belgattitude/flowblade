import type { DatasourceInterface } from "@flowblade/core";

import { KyselyQueryWithZodSchema } from "../integrations/kysely/kysely-query-with-zod-schema.ts";
import type { AnySelectQueryBuilder } from "../integrations/kysely/kysely-query-with-zod-schema.ts";
import {
  type CrossDatabaseCacheOptions,
  assertCacheOptions,
} from "./materialization-cache.ts";
import type { CrossDatabaseSource } from "./types.ts";

/**
 * A flowblade datasource with a query builder, ie: `KyselyDatasource`.
 */
export type QueryBuilderDatasource = DatasourceInterface & {
  readonly queryBuilder: unknown;
};

const KYSELY_DIALECTS: Readonly<Record<string, string>> = {
  MssqlAdapter: "mssql",
  MysqlAdapter: "mysql",
  PostgresAdapter: "pg",
  SqliteAdapter: "sqlite",
};

/**
 * `kysely/pg`, `kysely/mssql`... from the dialect adapter of the Kysely
 * instance of the datasource, `kysely` when it can't be told (ie: a custom
 * dialect). Pass `sourceDatabase` to `kyselySource()` to name it yourself.
 */
export const detectKyselySourceDatabase = (queryBuilder: unknown): string => {
  const getExecutor = (
    queryBuilder as {
      getExecutor?: () => { adapter?: { constructor?: { name?: string } } };
    } | null
  )?.getExecutor;
  let adapterName: string | undefined;
  try {
    adapterName = getExecutor?.call(queryBuilder)?.adapter?.constructor?.name;
  } catch {
    // not a Kysely instance
  }
  const dialect =
    adapterName === undefined ? undefined : KYSELY_DIALECTS[adapterName];
  return dialect === undefined ? "kysely" : `kysely/${dialect}`;
};

/**
 * Bind a query to the datasource that runs it.
 *
 * The query is built from the `queryBuilder` of the datasource, so it can't be
 * built for a database and run on another one.
 *
 * @example
 * ```typescript
 * const dsPg = new KyselyDatasource<PgDB>({ connection: pgKysely });
 *
 * const users = kyselySource(dsPg, {
 *   query: (qb) => qb.selectFrom("user").select(["id", "name"]),
 *   schema: z.strictObject({ id: z.int32(), name: z.string() }),
 * });
 *
 * // keep the materialized table for 10 minutes between runs
 * const cachedUsers = kyselySource(dsPg, {
 *   query: (qb) => qb.selectFrom("user").select(["id", "name"]),
 *   schema: z.strictObject({ id: z.int32(), name: z.string() }),
 *   cache: { namespace: "pg-main", ttl: "10m", tags: ["users"] },
 * });
 * ```
 */
export const kyselySource = <
  TDatasource extends QueryBuilderDatasource,
  TQuery extends AnySelectQueryBuilder,
>(
  datasource: TDatasource,
  params: {
    query: (queryBuilder: TDatasource["queryBuilder"]) => TQuery;
    schema: ConstructorParameters<
      typeof KyselyQueryWithZodSchema<TQuery>
    >[0]["schema"];
    /**
     * Reuse the materialized table between runs. The `namespace` must identify
     * the database of the datasource: the same query on two databases needs
     * two namespaces.
     */
    cache?: CrossDatabaseCacheOptions;
    /**
     * Name of the database the query reads, ie: `"kysely/pg"`. Detected from
     * the dialect of the datasource when not set.
     */
    sourceDatabase?: string;
  }
): CrossDatabaseSource => {
  if (params.cache !== undefined) {
    // fail early on invalid options
    assertCacheOptions(params.cache);
  }
  return {
    ...(params.cache === undefined ? {} : { cache: params.cache }),
    sourceDatabase:
      params.sourceDatabase ??
      detectKyselySourceDatabase(datasource.queryBuilder),
    datasource,
    source: new KyselyQueryWithZodSchema<TQuery>({
      query: params.query(datasource.queryBuilder),
      schema: params.schema,
    }),
  };
};

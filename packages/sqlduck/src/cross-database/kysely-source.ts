import type { DatasourceInterface } from "@flowblade/core";

import { KyselyQueryWithZodSchema } from "../integrations/kysely/kysely-query-with-zod-schema.ts";
import type { AnySelectQueryBuilder } from "../integrations/kysely/kysely-query-with-zod-schema.ts";
import type { CrossDatabaseSource } from "./types.ts";

/**
 * A flowblade datasource with a query builder, ie: `KyselyDatasource`.
 */
export type QueryBuilderDatasource = DatasourceInterface & {
  readonly queryBuilder: unknown;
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
  }
): CrossDatabaseSource => {
  return {
    datasource,
    source: new KyselyQueryWithZodSchema<TQuery>({
      query: params.query(datasource.queryBuilder),
      schema: params.schema,
    }),
  };
};

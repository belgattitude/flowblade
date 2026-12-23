import type { SelectQueryBuilder } from "kysely";

type SqlTagInformation = {
  text: string;
  values: unknown[];
};

/**
 * Turn a query of `createDuckKyselyQueryBuilder()` into the `text` and the
 * `values` accepted by the methods of `DuckdbDatasource`.
 *
 * @example
 * ```typescript
 * const query = qb.selectFrom("user").select(["id", "name"]);
 *
 * const { data } = await ds.queryOrThrow<DB["user"][]>(compileDuckQuery(query));
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const compileDuckQuery = <T extends SelectQueryBuilder<any, any, any>>(
  query: T
): SqlTagInformation => {
  const { sql, parameters } = query.compile();
  return {
    text: sql,
    values: parameters as unknown[],
  };
};

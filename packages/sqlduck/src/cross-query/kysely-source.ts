import type { DatasourceInterface } from "@flowblade/core";
import type { InferResult, InflightQueryAbortStrategy } from "kysely";

import { KyselyQueryWithZodSchema } from "../integrations/kysely/kysely-query-with-zod-schema.ts";
import type { AnySelectQueryBuilder } from "../integrations/kysely/kysely-query-with-zod-schema.ts";
import {
  type CrossQueryCacheOptions,
  assertCacheOptions,
} from "./materialization-cache.ts";
import type { CrossQuerySource } from "./types.ts";

/**
 * A flowblade datasource with a query builder, ie: `KyselyDatasource`.
 */
export type QueryBuilderDatasource = DatasourceInterface & {
  readonly queryBuilder: unknown;
  /** The strategy set in the `defaultOptions` of a `KyselyDatasource`. */
  readonly getDefaultStreamAbortStrategy?: () =>
    | InflightQueryAbortStrategy
    | undefined;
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
      getExecutor?: () => { adapter?: KyselyAdapterLike };
    } | null
  )?.getExecutor;
  let adapter: KyselyAdapterLike | undefined;
  try {
    adapter = getExecutor?.call(queryBuilder)?.adapter;
  } catch {
    // not a Kysely instance
  }
  if (adapter === undefined) {
    return "kysely";
  }
  const byName = KYSELY_DIALECTS[adapter.constructor?.name ?? ""];
  const dialect = byName ?? detectByCapabilities(adapter);
  return dialect === undefined ? "kysely" : `kysely/${dialect}`;
};

/** Whether the queries of a Kysely instance run in a transaction. */
const isInTransaction = (queryBuilder: unknown): boolean =>
  (queryBuilder as { isTransaction?: boolean } | null)?.isTransaction === true;

type KyselyAdapterLike = {
  constructor?: { name?: string };
  supportsOutput?: boolean;
  supportsReturning?: boolean;
  supportsTransactionalDdl?: boolean;
};

/**
 * The class names are mangled by minifiers (ie: a production Next.js bundle),
 * the capabilities of the adapters aren't: each dialect has its own.
 */
const detectByCapabilities = (
  adapter: KyselyAdapterLike
): string | undefined => {
  if (adapter.supportsOutput === true) {
    return "mssql";
  }
  if (adapter.supportsReturning === true) {
    return adapter.supportsTransactionalDdl === true ? "pg" : "sqlite";
  }
  if (adapter.supportsReturning === false) {
    return adapter.supportsTransactionalDdl === false ? "mysql" : undefined;
  }
  return undefined;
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
 *
 * @throws {Error} If the cache options are invalid.
 * @throws {unknown} If `query` throws while building the Kysely query.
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
    cache?: CrossQueryCacheOptions;
    /**
     * Name of the database the query reads, ie: `"kysely/pg"`. Detected from
     * the dialect of the datasource when not set.
     */
    sourceDatabase?: string;
    /**
     * What happens to the running query when the source is aborted: another
     * source failed, the `signal` or the `timeout` of the call aborted, or the
     * `CrossQuery` is closed. Cancelled on the database by default, with a
     * warning when the dialect can't (ie: SQLite). Not in a transaction: with
     * Postgres, the next queries of the transaction would fail.
     * @default "ignore query" in a transaction, or the one of the datasource `defaultOptions`, or "cancel query"
     */
    inflightQueryAbortStrategy?: InflightQueryAbortStrategy;
  }
): CrossQuerySource<InferResult<TQuery>[number]> => {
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
    streamOptions: {
      inflightQueryAbortStrategy:
        params.inflightQueryAbortStrategy ??
        // first: a transaction has the `defaultOptions` of its datasource
        (isInTransaction(datasource.queryBuilder)
          ? "ignore query"
          : (datasource.getDefaultStreamAbortStrategy?.() ?? "cancel query")),
    },
    source: new KyselyQueryWithZodSchema<TQuery>({
      query: params.query(datasource.queryBuilder),
      schema: params.schema,
    }),
  };
};

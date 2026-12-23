import type { DuckdbPriority } from "@flowblade/source-duckdb";
import type { SqlTag } from "@flowblade/sql-tag";
import type { Compilable, Kysely } from "kysely";

import {
  EXPORTABLE_QUERY,
  type ExportableQuery,
  type ExportableQueryHandle,
} from "../export/exportable-query.ts";
import {
  createCacheKey,
  type CrossQueryCallCacheOptions,
  parseDuration,
} from "./materialization-cache.ts";
import type {
  CrossQueryRefs,
  CrossQuerySources,
  CrossQueryTables,
  CompiledCrossQuery,
} from "./types.ts";

/**
 * What the `CrossQuery` that built a statement provides to run it. Internal.
 * @internal
 */
export type CrossQueryStatementEngine = {
  /** The `CrossQuery`, a statement can only be run by the one that built it. */
  readonly owner: object;
  /**
   * Materialize the sources of the statement, and give back its `sql`.
   * Throws `QErrors.QueryFailed` / `QErrors.Aborted`.
   */
  readonly open: (
    internals: CrossQueryStatementInternals,
    options: {
      signal?: AbortSignal | undefined;
      timeout?: number | undefined;
      priority?: DuckdbPriority | undefined;
    }
  ) => ReturnType<ExportableQueryHandle["open"]>;
};

/**
 * @internal
 */
export type CrossQueryStatementInternals = {
  readonly engine: CrossQueryStatementEngine;
  readonly sources: CrossQuerySources;
  readonly sql: (
    refs: CrossQueryRefs<CrossQuerySources>
  ) => SqlTag<unknown[]> | PromiseLike<SqlTag<unknown[]>>;
  readonly cache: CrossQueryCallCacheOptions | undefined;
};

/**
 * A query on the tables materialized from several sources, built with
 * `cross.queryBuilder`. It is immutable and does nothing until it is run by
 * the `CrossQuery` that built it (`query()`, `stream()`...) or exported by the
 * `QueryExporter` (`source`).
 *
 * `TData` is the type of the rows array, like the `query<TData>()` of the
 * datasources.
 */
export type CrossQueryStatement<TData extends unknown[] = unknown[]> =
  ExportableQuery & {
    /** The sources of the statement, by alias. */
    readonly sources: CrossQuerySources;
    /**
     * A copy of the statement with the cache options of its runs: the `ttl`
     * in force when a cached source is reused or loaded by the statement,
     * see `CrossQueryCallCacheOptions`.
     */
    cache: (options: CrossQueryCallCacheOptions) => CrossQueryStatement<TData>;
    /**
     * The compiled queries of the sources: their SQL, parameters and cache
     * key. The DuckDB query itself can't be compiled in advance, the names of
     * the temporary tables are generated when it runs.
     */
    compile: () => CompiledCrossQuery;
    /** Type of the rows, not set at runtime. */
    readonly "~rows"?: TData;
  };

/**
 * What the `kysely()` callback of a statement receives: the materialized
 * tables, and a Kysely instance typed with them.
 */
export type CrossQueryKyselyContext<TSources extends CrossQuerySources> =
  CrossQueryRefs<TSources> & {
    /**
     * Compile-only Kysely: the tables are the aliases of the sources, with the
     * row types of their queries. It never runs a query, the statement does.
     */
    db: Kysely<CrossQueryTables<TSources>>;
  };

/**
 * Sources of a cross query, waiting for their `sql()` or `kysely()`.
 */
export type CrossQueryWithSources<in out TSources extends CrossQuerySources> = {
  readonly sources: TSources;
  /**
   * A copy with the cache options of the runs of the statement.
   */
  cache: (
    options: CrossQueryCallCacheOptions
  ) => CrossQueryWithSources<TSources>;
  /**
   * The DuckDB query to run on the materialized tables. `ref` embeds the
   * tables in the `sql` tag.
   *
   * @example
   * ```typescript
   * const statement = cross.queryBuilder
   *   .with({ users, orders })
   *   .sql(({ ref }) => sql<{ name: string; total: number }>`
   *     SELECT u.name, sum(o.total) AS total
   *     FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
   *     GROUP BY 1`);
   * ```
   */
  sql: <TData extends unknown[]>(
    build: (refs: CrossQueryRefs<TSources>) => SqlTag<TData>
  ) => CrossQueryStatement<TData>;
  /**
   * Same as `sql()`, with a Kysely query on the tables of the sources: the
   * aliases are the table names, typed with the rows of the sources, so a
   * wrong table or column is a compile error and the type of the rows is
   * inferred. Kysely only compiles the query, DuckDB runs it.
   *
   * Use `sql()` for what Kysely can't express (DuckDB specific syntax...), or
   * Kysely's `sql` tag inside the query.
   *
   * An alias or a CTE named like a source is refused.
   *
   * @example
   * ```typescript
   * const statement = cross.queryBuilder
   *   .with({ users, orders })
   *   .kysely(({ db }) =>
   *     db
   *       .selectFrom("users as u")
   *       .innerJoin("orders as o", "o.user_id", "u.id")
   *       .select((eb) => [
   *         "u.name",
   *         eb.cast<number>(eb.fn.sum("o.total"), "integer").as("total"),
   *       ])
   *       .groupBy("u.name")
   *   );
   * ```
   */
  kysely: <TRow>(
    build: (context: CrossQueryKyselyContext<TSources>) => Compilable<TRow>
  ) => CrossQueryStatement<TRow[]>;
};

/**
 * Builds the statements of a `CrossQuery`, see `cross.queryBuilder`.
 */
export type CrossQueryBuilder = {
  /**
   * The sources to materialize, by alias. The aliases must be valid DuckDB
   * identifiers (letters, digits and underscores), there must be at least one
   * source: it is checked when the statement runs (`query()` returns a
   * `QUERY_FAILED` error, `stream()` and the exports throw).
   */
  with: <TSources extends CrossQuerySources>(
    sources: TSources
  ) => CrossQueryWithSources<TSources>;
};

// the internals are not part of the public shape of a statement
const internalsByStatement = new WeakMap<
  object,
  CrossQueryStatementInternals
>();

/**
 * @internal
 */
export const getStatementInternals = (
  statement: unknown
): CrossQueryStatementInternals | undefined =>
  typeof statement === "object" && statement !== null
    ? internalsByStatement.get(statement)
    : undefined;

const createStatement = <TData extends unknown[]>(
  internals: CrossQueryStatementInternals
): CrossQueryStatement<TData> => {
  const handle: ExportableQueryHandle = {
    open: async (params) => await internals.engine.open(internals, params),
  };
  const statement: CrossQueryStatement<TData> = {
    sources: internals.sources,
    cache: (options) => {
      parseCallCache(options);
      return createStatement<TData>({ ...internals, cache: options });
    },
    compile: () => compileSources(internals.sources),
    [EXPORTABLE_QUERY]: handle,
  };
  internalsByStatement.set(statement, internals);
  return Object.freeze(statement);
};

const parseCallCache = (options: CrossQueryCallCacheOptions): void => {
  if (options.ttl !== undefined) {
    parseDuration(options.ttl);
  }
};

const compileSources = (sources: CrossQuerySources): CompiledCrossQuery => {
  return {
    sources: Object.entries(sources).map(([alias, item]) => {
      const compiled = item.source.compile();
      return {
        alias,
        sql: compiled.sql,
        parameters: [...compiled.parameters],
        ...(item.sourceDatabase === undefined
          ? {}
          : { sourceDatabase: item.sourceDatabase }),
        ...(item.cache === undefined
          ? {}
          : {
              cache: {
                namespace: item.cache.namespace,
                key: createCacheKey({
                  namespace: item.cache.namespace,
                  sql: compiled.sql,
                  parameters: compiled.parameters,
                  schema: item.source.getSchema(),
                }),
              },
            }),
      };
    }),
  };
};

const createWithSources = <TSources extends CrossQuerySources>(
  engine: CrossQueryStatementEngine,
  sources: TSources,
  cache: CrossQueryCallCacheOptions | undefined
): CrossQueryWithSources<TSources> =>
  Object.freeze({
    sources,
    cache: (options: CrossQueryCallCacheOptions) => {
      parseCallCache(options);
      return createWithSources(engine, sources, options);
    },
    sql: <TData extends unknown[]>(
      build: (refs: CrossQueryRefs<TSources>) => SqlTag<TData>
    ): CrossQueryStatement<TData> =>
      createStatement<TData>({
        engine,
        sources,
        sql: build as CrossQueryStatementInternals["sql"],
        cache,
      }),
    kysely: <TRow>(
      build: (context: CrossQueryKyselyContext<TSources>) => Compilable<TRow>
    ): CrossQueryStatement<TRow[]> =>
      createStatement<TRow[]>({
        engine,
        sources,
        sql: async ({ ref, tables }) => {
          // Kysely is an optional peer dependency, only loaded when used
          const { compileKyselyStatement } =
            await import("./kysely-compile.ts");
          return compileKyselyStatement({
            tables,
            build: (db) =>
              build({
                db: db as unknown as Kysely<CrossQueryTables<TSources>>,
                ref: ref as CrossQueryRefs<TSources>["ref"],
                tables: tables as CrossQueryRefs<TSources>["tables"],
              }),
          });
        },
        cache,
      }),
  });

/**
 * @internal
 */
export const createCrossQueryBuilder = (
  engine: CrossQueryStatementEngine
): CrossQueryBuilder =>
  Object.freeze({
    with: <TSources extends CrossQuerySources>(sources: TSources) =>
      createWithSources(engine, sources, undefined),
  });

import type { DuckDBConnection } from "@duckdb/node-api";
import type {
  DatasourceDefaultOptions,
  DatasourceInterface,
  QueryOneOrThrowOptions,
  QueryOptions,
  QueryOrThrowOptions,
  QueryStreamOptions,
} from "@flowblade/core";
import type {
  DuckdbDatasource,
  DuckdbPriority,
  DuckdbPriorityOptions,
} from "@flowblade/source-duckdb";
import type { sql } from "@flowblade/sql-tag";
import type { Logger } from "@logtape/logtape";
import type { ZodObject } from "zod";

import type { LoadStrategy } from "../loader/types.ts";
import type { Table } from "../objects/table.ts";
import type {
  CrossQueryCacheDefaults,
  CrossQueryCacheOptions,
  CrossQueryCallCacheOptions,
  CrossQueryDuration,
} from "./materialization-cache.ts";

/**
 * Where the materialized tables are created.
 *
 * - `"memory"`: in the current database of the DuckDB connection (the default),
 * - `{ directory }`: on disk, for large sources. Each table has its own temporary
 *   database in this directory, removed with it: nothing to clean up,
 * - `{ database, schema? }`: in a database that is already attached.
 */
export type CrossQueryStorage =
  | "memory"
  | {
      /**
       * Created when it doesn't exist. Several processes can use the same one:
       * they never share a file.
       */
      directory: string;
      /**
       * Before the first load, delete the files that a crash left and that were
       * last written more than this time ago: a positive number of milliseconds,
       * or a duration like `"30s"` or `"1h"`. A more recent file may be in use.
       *
       * On a network drive, set it longer than your longest load.
       *
       * @default "1m"
       */
      cleanOlderThan?: CrossQueryDuration;
    }
  | { database: string; schema?: string };

/**
 * Options of `cross.query()` and `cross.queryOne()`.
 */
export type CrossQueryOptions = QueryOptions & DuckdbPriorityOptions;

/**
 * Options of `cross.queryOrThrow()`.
 */
export type CrossQueryOrThrowOptions = QueryOrThrowOptions &
  DuckdbPriorityOptions;

/**
 * Options of `cross.queryOneOrThrow()`.
 */
export type CrossQueryOneOrThrowOptions<TDefault = never> =
  QueryOneOrThrowOptions<TDefault> & DuckdbPriorityOptions;

/**
 * Options of `cross.stream()`.
 */
export type CrossQueryStreamOptions = QueryStreamOptions & {
  /**
   * Maximum time in milliseconds the consumer can take between two reads (not
   * the time to load the sources or to run the query). The stream holds the
   * temporary tables and keeps the DuckDB connection busy: once over, they are
   * released and the next read throws a `QErrors.Aborted`, with a
   * `TimeoutError` as `cause`. `Infinity` disables this safety net.
   *
   * It can't be longer than the `idleTimeoutMs` of the connection, 10 minutes by
   * default: raise it as well, on the `DuckdbDatasource` or the
   * `DuckdbConnectionManager`.
   *
   * @example
   * ```typescript
   * // each row can take up to 5 minutes to process
   * cross.stream(statement, { idleTimeoutMs: 5 * 60_000 }); // 5 minutes
   * ```
   *
   * @default 60_000 (60 seconds)
   */
  idleTimeoutMs?: number;
  /**
   * Priority of the call when it waits for a connection of a
   * `DuckdbConnectionManager`: the highest is served first. Not used with a
   * single connection.
   *
   * Defaults to the `priority` of the datasource.
   */
  priority?: DuckdbPriority;
};

/**
 * Default options of the `CrossQuery` methods: the ones of the datasources,
 * plus the `idleTimeoutMs` of `stream()`.
 */
export type CrossQueryDefaultOptions = DatasourceDefaultOptions & {
  stream?: Pick<CrossQueryStreamOptions, "idleTimeoutMs">;
};

export type CrossQueryParams = {
  /**
   * The DuckDB where the sources are materialized and queried.
   *
   * With a datasource using a `DuckdbConnectionManager`, several calls run at
   * the same time, each one on its own connection until its tables are dropped.
   * `maxConnections` limits their DuckDB queries, and `maxLoadingConnections` the
   * calls loading their sources.
   */
  duckdb: DuckdbDatasource | DuckDBConnection;
  /** @default "memory" */
  storage?: CrossQueryStorage;
  /**
   * How the rows are written into the materialized tables.
   * @default new ChunkAppenderStrategy()
   */
  strategy?: LoadStrategy;
  /**
   * Number of sources loaded at the same time.
   * @default 1
   */
  concurrency?: number;
  /**
   * Run identical source queries only once when several calls need them at the
   * same time: same datasource instance, SQL, parameters and schema. The other
   * calls wait for the load in progress and use its table.
   *
   * Nothing is kept afterwards: a later call loads again, see the `cache`
   * option of the sources to reuse a table. It applies to the sources without
   * `cache`, the others already share their loads.
   *
   * A call can get rows read slightly before it started, ie: without an update
   * done just before. Don't enable it when a datasource instance returns
   * different rows per user (ie: a session setting used by row-level security).
   *
   * @example
   * ```typescript
   * const cross = new CrossQuery({ duckdb, dedupeConcurrentLoads: true });
   *
   * // the source queries run once
   * await Promise.all([cross.query(statement), cross.query(statement)]);
   * ```
   * @default false
   */
  dedupeConcurrentLoads?: boolean;
  /**
   * Defaults of the sources with a `cache` option.
   * @example
   * ```typescript
   * // the sources only need `cache: { namespace }`
   * new CrossQuery({ duckdb, cache: { ttl: "5m" } });
   * ```
   */
  cache?: CrossQueryCacheDefaults;
  /**
   * Default options of the datasource methods, like the other datasources
   * (`query` and `stream` timeouts, `queryOrThrow` and `queryOneOrThrow`
   * error factories). The timeouts cover the sources and the DuckDB query.
   */
  defaultOptions?: CrossQueryDefaultOptions;
  logger?: Logger;
};

/**
 * Options of `CrossQuery.close()`.
 */
export type CrossQueryCloseOptions = {
  /**
   * By default `close()` closes immediately: the calls in progress are
   * aborted and their tables dropped.
   *
   * With `graceful`, the calls in progress are given time to finish first, and
   * are aborted once the `timeout` is over.
   * - `true`: wait up to 2 seconds
   * - `{ timeout }`: wait up to `timeout` (a number of milliseconds or a
   *   duration like `"500ms"`, `"5s"`)
   * @default false
   */
  graceful?: boolean | { timeout?: CrossQueryDuration };
};

/**
 * The query of a source and the schema of its table, ie: a
 * `KyselyQueryWithZodSchema`.
 */
export type CrossQuerySourceQuery = {
  /** The query, as the `stream()` of the datasource takes it. */
  readonly getQuery: () => unknown;
  readonly getSchema: () => ZodObject;
  /** The query in the dialect of its database, for the cache key. */
  readonly compile: () => { sql: string; parameters: readonly unknown[] };
};

/**
 * A query and the datasource that runs it, see `kyselySource()` and
 * `databricksSource()`.
 */
export type CrossQuerySource<out TRow = unknown> = {
  /** Type of the rows of the source, not set at runtime. */
  readonly "~row"?: TRow;
  readonly datasource: DatasourceInterface;
  readonly source: CrossQuerySourceQuery;
  /**
   * Options specific to the datasource, given to its `stream()`, ie: the
   * `inflightQueryAbortStrategy` of a `KyselyDatasource`. A `timeout` set here
   * also applies when the call has its own, the first one to abort wins.
   */
  readonly streamOptions?: Readonly<Record<string, unknown>>;
  /**
   * The database the query reads, ie: `kysely/pg`, `kysely/mssql`. Reported in
   * the meta and in `cross.cache.entries()`.
   */
  readonly sourceDatabase?: string;
  /**
   * Reuse the materialized table between runs, instead of dropping it once
   * the run is done. The tables are kept in the process, until they expire or
   * are invalidated, see `CrossQuery.cache`.
   */
  readonly cache?: CrossQueryCacheOptions;
};

/** Sources to materialize, by alias. */
export type CrossQuerySources = Record<string, CrossQuerySource>;

/** SQL fragment referencing a materialized table, ready for the `sql` tag. */
export type MaterializedRef = ReturnType<typeof sql.raw>;

export type CrossQueryContext<out TSources extends CrossQuerySources> = {
  dsDuck: DuckdbDatasource;
  /** The materialized tables, by source alias. */
  tables: { readonly [K in keyof TSources]: Table };
  /** The materialized tables as SQL fragments, by source alias. */
  ref: { readonly [K in keyof TSources]: MaterializedRef };
  signal?: AbortSignal;
};

/**
 * The tables of a cross query for Kysely, by source alias, with the row type
 * of each source.
 */
export type CrossQueryTables<out TSources extends CrossQuerySources> = {
  [K in keyof TSources]: TSources[K] extends CrossQuerySource<infer TRow>
    ? TRow
    : never;
};

/**
 * What the `sql` of a statement receives: the materialized tables.
 */
export type CrossQueryRefs<TSources extends CrossQuerySources> = Pick<
  CrossQueryContext<TSources>,
  "ref" | "tables"
>;

/**
 * Parameters of `cross.withTables()`.
 */
export type CrossQueryWithTablesParams<out TSources extends CrossQuerySources> =
  {
    sources: TSources;
    /** Stops the sources streams, the loads and is given to the callback. */
    signal?: AbortSignal;
    /** Cache options of this call, see `CrossQueryCallCacheOptions`. */
    cache?: CrossQueryCallCacheOptions;
    /**
     * Priority of the call when it waits for a connection of a
     * `DuckdbConnectionManager`: the highest is served first. Not used with a
     * single connection.
     *
     * Defaults to the `priority` of the datasource.
     */
    priority?: DuckdbPriority;
  };

/**
 * Result of `statement.compile()`.
 */
export type CompiledCrossQuery = {
  sources: {
    alias: string;
    /** SQL of the source query, in the dialect of its database. */
    sql: string;
    parameters: unknown[];
    sourceDatabase?: string;
    /** Set for the sources with a `cache` option. */
    cache?: { namespace: string; key: string };
  }[];
};

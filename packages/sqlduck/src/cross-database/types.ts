import type { DuckDBConnection } from "@duckdb/node-api";
import type { AsyncQResult, DatasourceInterface } from "@flowblade/core";
import type { DuckdbDatasource } from "@flowblade/source-duckdb";
import type { sql, SqlTag } from "@flowblade/sql-tag";
import type { Logger } from "@logtape/logtape";

import type {
  ToFileParams,
  ToObjectStorageParams,
  ToResponseParams,
} from "../export/types.ts";
import type { KyselyQueryWithZodSchema } from "../integrations/kysely/kysely-query-with-zod-schema.ts";
import type { LoadStrategy } from "../loader/types.ts";
import type { Table } from "../objects/table.ts";
import type {
  CrossDatabaseCacheDefaults,
  CrossDatabaseCacheOptions,
  CrossDatabaseCallCacheOptions,
} from "./materialization-cache.ts";

/**
 * Where the materialized tables are created.
 *
 * - `"memory"`: in the current database of the DuckDB connection (the default),
 * - `{ file }`: in a DuckDB file, attached by the `CrossDatabase` on first use
 *   and detached by `close()`,
 * - `{ database, schema? }`: in a database that is already attached.
 */
export type CrossDatabaseStorage =
  | "memory"
  | { file: string }
  | { database: string; schema?: string };

export type CrossDatabaseParams = {
  /** The DuckDB where the sources are materialized and queried. */
  duckdb: DuckdbDatasource | DuckDBConnection;
  /** @default "memory" */
  storage?: CrossDatabaseStorage;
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
   * Defaults of the sources with a `cache` option.
   * @example
   * ```typescript
   * // the sources only need `cache: { namespace }`
   * new CrossDatabase({ duckdb, cache: { ttl: "5m" } });
   * ```
   */
  cache?: CrossDatabaseCacheDefaults;
  logger?: Logger;
};

/**
 * A query and the datasource that runs it, see `kyselySource()`.
 */
export type CrossDatabaseSource = {
  readonly datasource: DatasourceInterface;
  readonly source: KyselyQueryWithZodSchema;
  /**
   * The database the query reads, ie: `kysely/pg`, `kysely/mssql`. Reported in
   * the meta and in `cross.cache.entries()`.
   */
  readonly sourceDatabase?: string;
  /**
   * Reuse the materialized table between runs, instead of dropping it once
   * the run is done. The tables are kept in the process, until they expire or
   * are invalidated, see `CrossDatabase.cache`.
   */
  readonly cache?: CrossDatabaseCacheOptions;
};

/** Sources to materialize, by alias. */
export type CrossDatabaseSources = Record<string, CrossDatabaseSource>;

/** SQL fragment referencing a materialized table, ready for the `sql` tag. */
export type MaterializedRef = ReturnType<typeof sql.raw>;

export type CrossDatabaseContext<TSources extends CrossDatabaseSources> = {
  dsDuck: DuckdbDatasource;
  /** The materialized tables, by source alias. */
  tables: { readonly [K in keyof TSources]: Table };
  /** The materialized tables as SQL fragments, by source alias. */
  ref: { readonly [K in keyof TSources]: MaterializedRef };
  signal?: AbortSignal;
};

export type CrossDatabaseQueryParams<
  TSources extends CrossDatabaseSources,
  TData extends unknown[],
> = {
  sources: TSources;
  /** Query to run in DuckDB on the materialized tables. */
  query: (context: CrossDatabaseContext<TSources>) => AsyncQResult<TData>;
  /** Stops the sources streams, the loads and is given to `query`. */
  signal?: AbortSignal;
  /** Cache options of this call, see `CrossDatabaseCallCacheOptions`. */
  cache?: CrossDatabaseCallCacheOptions;
};

export type CrossDatabaseStreamParams<
  TSources extends CrossDatabaseSources,
  TRow,
> = {
  sources: TSources;
  /** Query to stream in DuckDB on the materialized tables. */
  query: (context: CrossDatabaseContext<TSources>) => AsyncIterable<TRow>;
  /** Stops the sources streams, the loads and is given to `query`. */
  signal?: AbortSignal;
  /** Cache options of this call, see `CrossDatabaseCallCacheOptions`. */
  cache?: CrossDatabaseCallCacheOptions;
};

/**
 * Parameters of the `CrossDatabase` exports: the ones of the `QueryExporter`
 * method, where `sql` is a function of the materialized tables and the
 * `source` and `materialization` options are replaced by `sources`.
 */
export type CrossDatabaseExportParams<
  TSources extends CrossDatabaseSources,
  TExportParams,
> = Omit<TExportParams, "sql" | "source" | "materialization"> & {
  sources: TSources;
  /** Query to export, on the materialized tables. */
  sql: (context: CrossDatabaseContext<TSources>) => SqlTag<unknown[]>;
  /** Cache options of this call, see `CrossDatabaseCallCacheOptions`. */
  cache?: CrossDatabaseCallCacheOptions;
};

export type CrossDatabaseToFileParams<TSources extends CrossDatabaseSources> =
  CrossDatabaseExportParams<TSources, ToFileParams>;

export type CrossDatabaseToObjectStorageParams<
  TSources extends CrossDatabaseSources,
> = CrossDatabaseExportParams<TSources, ToObjectStorageParams>;

export type CrossDatabaseToResponseParams<
  TSources extends CrossDatabaseSources,
> = CrossDatabaseExportParams<TSources, ToResponseParams>;

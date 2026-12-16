import type {
  AsyncQResult,
  QMetaMaterializationSpan,
  QMetaSpan,
} from "@flowblade/core";
import { QErrors, QMeta } from "@flowblade/core";
import { createQResultError } from "@flowblade/core/datasource";
import {
  isInConnectionTransaction,
  type DuckdbDatasource,
} from "@flowblade/source-duckdb";
import { sql as sqlTag } from "@flowblade/sql-tag";
import type { Logger } from "@logtape/logtape";
import { customAlphabet } from "nanoid/non-secure";

import { QueryExporter } from "../export/query-exporter.ts";
import type {
  ExportedFile,
  ExportedObject,
  ToFileParams,
  ToObjectStorageParams,
  ToResponseParams,
} from "../export/types.ts";
import {
  countMaterializedTableRows,
  dropTableQuietly,
  getInvalidMaterializationTarget,
} from "../integrations/kysely/materialize-kysely-query.ts";
import {
  createMaterializationSpan,
  toDuckdbDatasource,
} from "../integrations/kysely/with-materialized-kysely-query.ts";
import { DuckTableLoader } from "../loader/duck-table-loader.ts";
import { ChunkAppenderStrategy } from "../loader/strategies/chunk-appender/chunk-appender-strategy.ts";
import type { LoadResult, LoadStrategy } from "../loader/types.ts";
import { assertPositiveInteger } from "../loader/utils/assert-positive-integer.ts";
import { sqlduckDefaultLogtapeLogger } from "../logger/sqlduck-default-logtape-logger.ts";
import { DuckDatabaseManager } from "../manager/database/duck-database-manager.ts";
import type { Table } from "../objects/table.ts";
import { createRandomTable } from "../table/create-random-table.ts";
import { getErrorMessage } from "../utils/get-error-message.ts";
import { isDuckdbValidIdentifier } from "../validation/core/is-duckdb-valid-identifier.ts";
import type { TableSchemaZod } from "../validation/zod/table-schema-zod.ts";
import {
  type CacheEntry,
  createCacheKey,
  type CrossDatabaseCallCacheOptions,
  type CrossDatabaseCacheEntryInfo,
  type CrossDatabaseDuration,
  type CrossDatabaseInvalidateParams,
  MaterializationCache,
  type NormalizedCacheOptions,
  normalizeCacheOptions,
  parseDuration,
} from "./materialization-cache.ts";
import type {
  CrossDatabaseContext,
  CrossDatabaseExportParams,
  CrossDatabaseParams,
  CrossDatabaseQueryParams,
  CrossDatabaseSource,
  CrossDatabaseStreamParams,
  CrossDatabaseSources,
  CrossDatabaseStorage,
  CrossDatabaseToFileParams,
  CrossDatabaseToObjectStorageParams,
  CrossDatabaseToResponseParams,
} from "./types.ts";

type Target = { database?: string; schema?: string };

type Item = {
  alias: string;
  source: CrossDatabaseSource;
  /** Replaced by the cached table when there is one. */
  table: Table;
  cache?: {
    options: NormalizedCacheOptions;
    key: string;
    /** Set when the call has a ttl: older tables are not reused. */
    maxAgeMs?: number;
  };
  /** Set when the table comes from the cache, and must be given back. */
  entry?: CacheEntry<LoadResult>;
  /** How the table was obtained, set once loaded. */
  origin?: MaterializationOrigin;
};

type MaterializationOrigin = NonNullable<QMetaMaterializationSpan["origin"]>;

/**
 * A source can't be materialized: carries the spans of the steps done.
 */
class MaterializeError extends Error {
  readonly spans: QMetaSpan[];
  constructor(
    message: string,
    options: { cause: unknown; spans: QMetaSpan[] }
  ) {
    super(message, { cause: options.cause });
    this.name = "MaterializeError";
    this.spans = options.spans;
  }
}

type Materialized<TSources extends CrossDatabaseSources> = {
  context: CrossDatabaseContext<TSources>;
  /** The steps done to materialize: attach and one span per source. */
  spans: QMetaSpan[];
  /** Drop or give back the tables, returns the span of the step. */
  release: () => Promise<QMetaSpan>;
};

const getCacheOrigin = (params: {
  loadedHere: boolean;
  hit: boolean;
  /** Invalidated while loading: used by the call, dropped afterwards. */
  retired: boolean;
}): MaterializationOrigin => {
  if (params.loadedHere) {
    return params.retired ? "loaded" : "cache-miss";
  }
  return params.hit ? "cache-hit" : "cache-shared";
};

const summarizeOrigins = (items: Item[]): string => {
  const counts = new Map<string, number>();
  for (const { origin = "loaded" } of items) {
    counts.set(origin, (counts.get(origin) ?? 0) + 1);
  }
  return [...counts].map(([origin, count]) => `${count} ${origin}`).join(", ");
};

const randomSuffix = customAlphabet("abcdefghijklmnopqrstuvwxyz", 8);

/**
 * Materialize queries of several databases in DuckDB (in memory or in a file),
 * to query them together with a single DuckDB query.
 *
 * Sources are streamed from their own datasource into temporary tables, named
 * after their alias. The tables are dropped once the query is done.
 *
 * @example
 * ```typescript
 * const dsPg = new KyselyDatasource<PgDB>({ connection: pgKysely });
 * const dsMssql = new KyselyDatasource<MssqlDB>({ connection: mssqlKysely });
 *
 * const cross = new CrossDatabase({
 *   duckdb: dsDuck,
 *   storage: { file: "/data/scratch.duckdb" },
 * });
 *
 * const result = await cross.query({
 *   sources: {
 *     users: kyselySource(dsPg, {
 *       query: (qb) => qb.selectFrom("user").select(["id", "name"]),
 *       schema: z.strictObject({ id: z.int32(), name: z.string() }),
 *     }),
 *     orders: kyselySource(dsMssql, {
 *       query: (qb) => qb.selectFrom("order").select(["user_id", "total"]),
 *       schema: z.strictObject({ user_id: z.int32(), total: z.number() }),
 *     }),
 *   },
 *   query: ({ dsDuck, ref }) =>
 *     dsDuck.query(sql`
 *       SELECT u.name, sum(o.total) AS total
 *       FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
 *       GROUP BY 1`),
 * });
 * ```
 */
export class CrossDatabase {
  readonly #dsDuck: DuckdbDatasource;
  readonly #storage: CrossDatabaseStorage;
  readonly #strategy: LoadStrategy;
  readonly #concurrency: number;
  readonly #logger: Logger;
  /** Ttl of the cached sources that have none. */
  readonly #defaultTtl: CrossDatabaseDuration | undefined;
  readonly #cache = new MaterializationCache<LoadResult>(
    async (table) => await dropTableQuietly(this.#dsDuck, table)
  );
  #target: Promise<Target> | undefined;
  #attachedAlias: string | undefined;
  #activeRuns = 0;
  #isClosing = false;
  #closePromise: Promise<void> | undefined;
  readonly #idleWaiters: (() => void)[] = [];

  readonly #beginRun = (): (() => void) => {
    if (this.#isClosing) {
      throw new Error("CrossDatabase is closing");
    }
    this.#activeRuns++;
    let finished = false;
    return () => {
      if (finished) {
        return;
      }
      finished = true;
      this.#activeRuns--;
      if (this.#activeRuns === 0) {
        for (const resolve of this.#idleWaiters.splice(0)) {
          resolve();
        }
      }
    };
  };

  constructor(params: CrossDatabaseParams) {
    const { duckdb, storage = "memory", strategy, concurrency = 1 } = params;
    assertPositiveInteger(concurrency, "concurrency");
    if (storage !== "memory" && "database" in storage) {
      const invalid = getInvalidMaterializationTarget(storage);
      if (invalid !== null) {
        throw new Error(invalid);
      }
    }
    this.#dsDuck = toDuckdbDatasource(duckdb);
    this.#storage = storage;
    this.#strategy = strategy ?? new ChunkAppenderStrategy();
    this.#concurrency = concurrency;
    this.#logger = params.logger ?? sqlduckDefaultLogtapeLogger;
    if (params.cache?.ttl !== undefined) {
      // fail early on an invalid ttl
      parseDuration(params.cache.ttl);
    }
    this.#defaultTtl = params.cache?.ttl;
  }

  /**
   * Materialize the sources, run `query` in DuckDB on the materialized tables,
   * then drop the tables (best effort), whatever the outcome.
   *
   * It never throws: a failed source or query, or a `query` callback that
   * throws, is returned as a `QResult` error (code "QUERY_FAILED", or
   * "ABORTED" with the abort reason as `cause` when aborted with `signal`).
   * The meta of the result has a `materialization` span per source.
   */
  query = async <
    TSources extends CrossDatabaseSources,
    TData extends unknown[] = unknown[],
  >(
    params: CrossDatabaseQueryParams<TSources, TData>
  ): AsyncQResult<TData> => {
    const { sources, query, signal, cache } = params;
    let materialized: Materialized<TSources>;
    try {
      materialized = await this.#materialize(sources, signal, cache);
    } catch (error) {
      const aborted = signal?.aborted === true;
      // the abort reason, like the datasources do
      const cause: unknown = aborted ? signal.reason : error;
      const meta = new QMeta({});
      // the steps done before the failure
      if (error instanceof MaterializeError) {
        for (const span of error.spans) {
          meta.addSpan(span);
        }
      }
      return createQResultError(
        {
          message: getErrorMessage(error),
          code: aborted ? "ABORTED" : "QUERY_FAILED",
          cause,
        },
        meta
      );
    }
    let result: Awaited<AsyncQResult<TData>>;
    try {
      result = await query(materialized.context);
    } catch (error) {
      // the callback threw instead of returning a result: still never throws
      const aborted = signal?.aborted === true;
      const cause: unknown = aborted ? signal.reason : error;
      const meta = new QMeta({});
      for (const span of materialized.spans) {
        meta.addSpan(span);
      }
      meta.addSpan(await materialized.release());
      return createQResultError(
        {
          message: getErrorMessage(error),
          code: aborted ? "ABORTED" : "QUERY_FAILED",
          cause,
        },
        meta
      );
    }
    // prepend in reverse to keep the order of the steps
    for (const span of materialized.spans.toReversed()) {
      result.meta.prependSpan(span);
    }
    result.meta.addSpan(await materialized.release());
    return result;
  };

  /**
   * Same as `query()`, but streams the rows of the DuckDB query instead of
   * returning them all: the sources are materialized when the iteration
   * starts, and the tables are dropped (best effort) once the iteration ends,
   * whatever the outcome (completion, `break` or error).
   *
   * Like the datasources `stream()`, it throws when iterated: a
   * `QErrors.QueryFailed` when a source can't be materialized, a
   * `QErrors.Aborted` when aborted with `signal`, or what `query` throws.
   *
   * The DuckDB connection is busy until the iteration ends: don't run another
   * query on it in the loop.
   *
   * @yields Each row of the DuckDB query.
   * @throws QErrors.QueryFailed, QErrors.Aborted
   *
   * @example
   * ```typescript
   * for await (const row of cross.stream({
   *   sources: { users, orders },
   *   query: ({ dsDuck, ref, signal }) =>
   *     dsDuck.stream(sql`SELECT * FROM ${ref.users}`, { signal }),
   * })) {
   *   console.log(row);
   * }
   * ```
   */
  async *stream<TSources extends CrossDatabaseSources, TRow = unknown>(
    params: CrossDatabaseStreamParams<TSources, TRow>
  ): AsyncIterableIterator<TRow> {
    const { sources, query, signal, cache } = params;
    const materialized = await this.#materializeOrThrow(sources, signal, cache);
    try {
      yield* query(materialized.context);
    } finally {
      await materialized.release();
    }
  }

  /**
   * Materialize the sources, export the DuckDB query `sql` to a file with the
   * `QueryExporter` (CSV, Parquet or Excel), then drop the tables whatever
   * the outcome. The rows of the export never go through JavaScript.
   *
   * Like the `QueryExporter`, it throws: `QErrors.QueryFailed` when a source
   * can't be materialized, `QErrors.Aborted` when aborted with `signal`.
   *
   * @example
   * ```typescript
   * const exported = await cross.toFile({
   *   sources: { users, orders },
   *   sql: ({ ref }) => sql`
   *     SELECT u.name, sum(o.total) AS total
   *     FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
   *     GROUP BY 1`,
   *   format: { type: "parquet" },
   *   file: "/data/exports/totals.parquet",
   * });
   * ```
   */
  toFile = async <TSources extends CrossDatabaseSources>(
    params: CrossDatabaseToFileParams<TSources>
  ): Promise<ExportedFile> =>
    await this.#export<TSources, ToFileParams, ExportedFile>(
      params,
      (exporter, exportParams) => exporter.toFile(exportParams)
    );

  /**
   * Same as `toFile()`, to an object storage (Azure, S3, GCS, R2).
   */
  toObjectStorage = async <TSources extends CrossDatabaseSources>(
    params: CrossDatabaseToObjectStorageParams<TSources>
  ): Promise<ExportedObject> =>
    await this.#export<TSources, ToObjectStorageParams, ExportedObject>(
      params,
      (exporter, exportParams) => exporter.toObjectStorage(exportParams)
    );

  /**
   * Same as `toFile()`, as a download `Response`. The tables are dropped
   * before the response is returned: the export is done by then.
   */
  toResponse = async <TSources extends CrossDatabaseSources>(
    params: CrossDatabaseToResponseParams<TSources>
  ): Promise<Response> =>
    await this.#export<TSources, ToResponseParams, Response>(
      params,
      (exporter, exportParams) => exporter.toResponse(exportParams)
    );

  /**
   * The materialized tables kept for the sources with a `cache` option.
   *
   * They live in the process (and in the storage of the `CrossDatabase`):
   * they are dropped when they expire (lazily, at the next run, or with
   * `prune()`), when invalidated and on `close()`. A table in use by a run is
   * dropped once the run is done.
   *
   * @example
   * ```typescript
   * // the next run reloads the sources tagged 'users'
   * cross.cache.invalidate({ tags: ["users"] });
   * // or all the sources of a database
   * cross.cache.invalidate({ namespace: "pg-main" });
   * ```
   */
  readonly cache = {
    /**
     * Stop serving the entries with any of the `tags`, or of the `namespace`:
     * the next run loads them again.
     * @returns The number of invalidated entries.
     */
    invalidate: (params: CrossDatabaseInvalidateParams): number =>
      this.#cache.invalidate(params),
    /**
     * Drop the expired tables.
     * @returns The number of pruned entries.
     */
    prune: (): number => this.#cache.prune(),
    /** Drop all the cached tables. */
    clear: async (): Promise<void> => await this.#cache.clear(),
    /** Number of cached tables that can be served. */
    size: (): number => this.#cache.size,
    /**
     * The cached tables that can be served, with their `expiresAt` (end of
     * their `ttl`), `tags` and `namespace`. Expired tables are listed until
     * they are pruned or loaded again.
     */
    entries: (): CrossDatabaseCacheEntryInfo[] =>
      this.#cache.entries().map((entry) => {
        return {
          tableName: entry.table.getFullName(),
          ...(entry.sourceDatabase === undefined
            ? {}
            : { sourceDatabase: entry.sourceDatabase }),
          namespace: entry.namespace,
          tags: entry.tags,
          loadedAt: new Date(entry.loadedAt),
          loadTimeMs: entry.result.timeMs,
          rows: entry.result.totalRows,
          expiresAt: new Date(entry.expiresAt),
          inUse: entry.refs,
        };
      }),
  };

  /**
   * Drop the cached tables, then detach the database file attached by the
   * `CrossDatabase` (`storage: { file }`), the file itself is kept.
   */
  close = async (): Promise<void> => {
    if (this.#closePromise !== undefined) {
      await this.#closePromise;
      return;
    }
    this.#isClosing = true;
    const closing = (async () => {
      if (this.#activeRuns > 0) {
        const idle = Promise.withResolvers<undefined>();
        this.#idleWaiters.push(() => idle.resolve(undefined));
        await idle.promise;
      }
      // an attachment in progress sets the alias when done: wait for it, or the
      // file would stay attached
      const attaching = this.#target;
      await this.#cache.clear();
      await attaching?.catch(() => undefined);
      const alias = this.#attachedAlias;
      if (alias !== undefined) {
        await new DuckDatabaseManager(this.#dsDuck.getConnection(), {
          logger: this.#logger,
        }).detach(alias);
      }
      this.#attachedAlias = undefined;
      this.#target = undefined;
    })();
    this.#closePromise = closing;
    try {
      await closing;
    } finally {
      this.#closePromise = undefined;
      this.#isClosing = false;
    }
  };

  readonly #export = async <
    TSources extends CrossDatabaseSources,
    TExportParams,
    TResult,
  >(
    params: CrossDatabaseExportParams<TSources, TExportParams>,
    run: (
      exporter: QueryExporter,
      exportParams: TExportParams
    ) => Promise<TResult>
  ): Promise<TResult> => {
    const { sources, sql, cache, ...rest } = params;
    const { signal } = rest as { signal?: AbortSignal };
    const materialized = await this.#materializeOrThrow(sources, signal, cache);
    try {
      const exporter = new QueryExporter({
        datasource: this.#dsDuck,
        logger: this.#logger,
      });
      return await run(exporter, {
        ...rest,
        sql: sql(materialized.context),
      } as unknown as TExportParams);
    } finally {
      await materialized.release();
    }
  };

  /**
   * Materialize the sources, throwing the errors of the datasources
   * (`QErrors.QueryFailed`, or `QErrors.Aborted` when aborted with `signal`).
   */
  readonly #materializeOrThrow = async <TSources extends CrossDatabaseSources>(
    sources: TSources,
    signal: AbortSignal | undefined,
    callCache: CrossDatabaseCallCacheOptions | undefined
  ): Promise<Materialized<TSources>> => {
    try {
      return await this.#materialize(sources, signal, callCache);
    } catch (error) {
      if (signal?.aborted === true) {
        throw new QErrors.Aborted(getErrorMessage(error), {
          cause: signal.reason,
        });
      }
      throw new QErrors.QueryFailed(getErrorMessage(error), { cause: error });
    }
  };

  readonly #resolveTarget = async (): Promise<{
    target: Target;
    /** Time to attach the file, when attached by this call. */
    attachMs?: number;
  }> => {
    const storage = this.#storage;
    if (storage === "memory") {
      return { target: {} };
    }
    if ("database" in storage) {
      return {
        target: {
          database: storage.database,
          ...(storage.schema === undefined ? {} : { schema: storage.schema }),
        },
      };
    }
    const start = Date.now();
    const attaching = this.#target === undefined;
    this.#target ??= this.#attachFile(storage.file);
    try {
      const target = await this.#target;
      return attaching ? { target, attachMs: Date.now() - start } : { target };
    } catch (error) {
      this.#target = undefined;
      throw error;
    }
  };

  readonly #attachFile = async (file: string): Promise<Target> => {
    const alias = `crossdb_${randomSuffix()}`;
    await new DuckDatabaseManager(this.#dsDuck.getConnection(), {
      logger: this.#logger,
    }).attachIfNotExists({ type: "filesystem", path: file, alias });
    this.#attachedAlias = alias;
    return { database: alias };
  };

  readonly #materialize = async <TSources extends CrossDatabaseSources>(
    sources: TSources,
    signal: AbortSignal | undefined,
    callCache?: CrossDatabaseCallCacheOptions
  ): Promise<Materialized<TSources>> => {
    const finish = this.#beginRun();
    try {
      const materialized = await this.#materializeRun(
        sources,
        signal,
        callCache
      );
      let releasePromise: Promise<QMetaSpan> | undefined;
      return {
        ...materialized,
        release: async () => {
          releasePromise ??= (async () => {
            try {
              return await materialized.release();
            } finally {
              finish();
            }
          })();
          return await releasePromise;
        },
      };
    } catch (error) {
      finish();
      throw error;
    }
  };

  readonly #materializeRun = async <TSources extends CrossDatabaseSources>(
    sources: TSources,
    signal: AbortSignal | undefined,
    callCache?: CrossDatabaseCallCacheOptions
  ): Promise<Materialized<TSources>> => {
    const callTtlMs =
      callCache?.ttl === undefined ? undefined : parseDuration(callCache.ttl);
    const entries = Object.entries(sources);
    if (entries.length === 0) {
      throw new Error("At least one source is required");
    }
    for (const [alias] of entries) {
      if (!isDuckdbValidIdentifier(alias)) {
        throw new Error(
          `Invalid source alias '${alias}', only alphanumeric characters and underscores are allowed`
        );
      }
    }
    const inTransaction = isInConnectionTransaction(
      this.#dsDuck.getConnection()
    );
    // lazy cleanup outside transactions, which may roll back
    if (!inTransaction) {
      this.#cache.prune();
    }
    const { target, attachMs } = await this.#resolveTarget();
    // the names are generated from validated aliases
    const items: Item[] = entries.map(([alias, source]) => {
      const uncached = source.cache === undefined || inTransaction;
      const item: Item = {
        alias,
        source,
        table: createRandomTable({
          prefix: `${uncached ? "_mat" : "_cache"}_${alias}`,
          ...target,
        }),
      };
      if (source.cache !== undefined && !inTransaction) {
        // the call wins over the source, which wins over the default
        const options = normalizeCacheOptions(
          source.cache,
          callCache?.ttl ?? source.cache.ttl ?? this.#defaultTtl
        );
        const compiled = source.source.getQuery().compile();
        item.cache = {
          options,
          ...(callTtlMs === undefined ? {} : { maxAgeMs: callTtlMs }),
          key: createCacheKey({
            namespace: options.namespace,
            sql: compiled.sql,
            parameters: compiled.parameters,
            schema: source.source.getSchema(),
          }),
        };
      }
      return item;
    });
    const spans: QMetaSpan[] = [];
    if (attachMs !== undefined) {
      spans.push({
        type: "cross-database:attach",
        timeMs: attachMs,
        affectedRows: 0,
      });
    }
    const release = async (): Promise<QMetaSpan> => {
      const start = Date.now();
      const kept = items.flatMap((item) =>
        item.entry === undefined ? [] : [item.entry]
      );
      // not cached sources: the table of a failed load is dropped as well
      const dropped = items.filter((item) => item.cache === undefined);
      for (const entry of kept) {
        this.#cache.release(entry);
      }
      await Promise.all(
        dropped.map(
          async (item) => await dropTableQuietly(this.#dsDuck, item.table)
        )
      );
      const timeMs = Date.now() - start;
      this.#logger.debug(
        "Cleaned up in {timeMs}ms: {dropped} table(s) dropped, {kept} cached table(s) released",
        { timeMs, dropped: dropped.length, kept: kept.length }
      );
      return {
        type: "cross-database:cleanup",
        timeMs,
        affectedRows: dropped.length,
      };
    };
    const toSpans = (results: (LoadResult | undefined)[]): QMetaSpan[] =>
      items.flatMap((item, index) => {
        const result = results[index];
        return result === undefined
          ? []
          : [
              createMaterializationSpan({
                ddl: result.createTableDDL ?? "",
                timeMs: result.timeMs,
                affectedRows: result.totalRows,
                tableName: item.table.getFullName(),
                alias: item.alias,
                ...(item.source.sourceDatabase === undefined
                  ? {}
                  : { sourceDatabase: item.source.sourceDatabase }),
                ...(item.origin === undefined ? {} : { origin: item.origin }),
              }),
            ];
      });

    this.#logger.debug("Materializing {count} source(s): {aliases}", {
      count: items.length,
      aliases: items.map((item) => item.alias).join(", "),
    });
    const start = Date.now();
    const { results, failure } = await this.#loadAll(items, signal);
    if (failure !== undefined) {
      const cleanup = await release();
      throw new MaterializeError(
        `Can't materialize source '${failure.alias}' into table ${failure.table} - ${getErrorMessage(failure.cause)}`,
        {
          cause: failure.cause,
          spans: [...spans, ...toSpans(results), cleanup],
        }
      );
    }
    this.#logger.debug(
      "Materialized {count} source(s) in {timeMs}ms ({summary})",
      {
        count: items.length,
        timeMs: Date.now() - start,
        summary: summarizeOrigins(items),
      }
    );

    const context = {
      dsDuck: this.#dsDuck,
      tables: Object.fromEntries(items.map((i) => [i.alias, i.table])),
      ref: Object.fromEntries(
        // the name is generated (validated identifiers)
        items.map((i) => [i.alias, sqlTag.raw(i.table.getFullName())])
      ),
      ...(signal === undefined ? {} : { signal }),
    } as CrossDatabaseContext<TSources>;
    return { context, spans: [...spans, ...toSpans(results)], release };
  };

  /**
   * Load the sources, `concurrency` at a time. The first failure aborts the
   * loads in progress and the ones not started.
   */
  readonly #loadAll = async (
    items: Item[],
    signal: AbortSignal | undefined
  ): Promise<{
    results: (LoadResult | undefined)[];
    failure?: { alias: string; table: string; cause: unknown };
  }> => {
    const controller = new AbortController();
    const loadSignal =
      signal === undefined
        ? controller.signal
        : AbortSignal.any([signal, controller.signal]);
    const results: (LoadResult | undefined)[] = [];
    let failure: { alias: string; table: string; cause: unknown } | undefined;
    let next = 0;

    const worker = async (): Promise<void> => {
      while (failure === undefined && next < items.length) {
        const index = next++;
        const item = items[index];
        if (item === undefined) {
          return;
        }
        try {
          loadSignal.throwIfAborted();
          results[index] = await this.#loadSource(item, loadSignal);
        } catch (error) {
          if (failure === undefined) {
            failure = {
              alias: item.alias,
              table: item.table.getFullName(),
              cause: error,
            };
            controller.abort(error);
          }
        }
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(this.#concurrency, items.length) },
        async () => await worker()
      )
    );
    return failure === undefined ? { results } : { results, failure };
  };

  readonly #loadSource = async (
    item: Item,
    signal: AbortSignal
  ): Promise<LoadResult> => {
    const { cache } = item;
    if (cache === undefined) {
      item.origin = "loaded";
      return await this.#loadInto(item, signal);
    }
    const start = Date.now();
    let loadedHere = false;
    const { entry, hit } = await this.#cache.acquire({
      key: cache.key,
      options: cache.options,
      maxAgeMs: cache.maxAgeMs,
      signal,
      // The cache aborts this load when its last waiting run gives up.
      load: async (loadSignal) => {
        loadedHere = true;
        const { table } = item;
        try {
          const result = await this.#loadInto(item, loadSignal);
          return {
            table,
            result,
            sourceDatabase: item.source.sourceDatabase,
          };
        } catch (error) {
          await dropTableQuietly(this.#dsDuck, table);
          throw error;
        }
      },
    });
    item.entry = entry;
    item.table = entry.table;
    item.origin = getCacheOrigin({
      loadedHere,
      hit,
      retired: entry.retired,
    });
    this.#logger.debug(
      "Source '{alias}': {origin}, table '{table}' (namespace '{namespace}', key '{key}')",
      {
        alias: item.alias,
        origin: item.origin,
        table: entry.table.getFullName(),
        namespace: cache.options.namespace,
        key: cache.key,
      }
    );
    if (item.origin === "cache-miss") {
      return entry.result;
    }
    // nothing loaded by this run: the time is the one spent waiting, if any
    return {
      ...entry.result,
      timeMs: hit ? 0 : Date.now() - start,
      createTableDDL: "",
    };
  };

  readonly #loadInto = async (
    { alias, source: { datasource, source }, table }: Item,
    signal: AbortSignal
  ): Promise<LoadResult> => {
    const strategy = this.#strategy;
    const result = await new DuckTableLoader({
      conn: this.#dsDuck.getConnection(),
      strategy,
      logger: this.#logger,
    }).load({
      table,
      schema: source.getSchema() as TableSchemaZod,
      rows: datasource.stream(source.getQuery(), {
        // the name of the query in the datasource logs
        name: alias,
        chunkSize: strategy.chunkSize,
        signal,
      }),
      mode: "create",
      checkpoint: { onComplete: table.databaseName !== undefined },
      signal,
    });
    const materializedRows = await countMaterializedTableRows(
      this.#dsDuck,
      table
    );
    const actualResult = { ...result, totalRows: materializedRows };
    this.#logger.debug(
      "Materialized source '{alias}' into table '{table}' ({rowCount} rows) in {timeMs}ms",
      {
        alias,
        table: table.getFullName(),
        rowCount: actualResult.totalRows,
        timeMs: actualResult.timeMs,
      }
    );
    return actualResult;
  };
}

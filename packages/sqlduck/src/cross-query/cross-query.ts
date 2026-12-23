import type { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import type {
  AsyncQResult,
  DatasourceInterface,
  QMetaMaterializationSpan,
  QMetaSpan,
  QueryOneQError,
  QueryQError,
} from "@flowblade/core";
import { QErrors, QMeta } from "@flowblade/core";
import {
  assertValidDefaultTimeouts,
  combineSignals,
  createQResultError,
  createQuerySignal,
  getDataOrThrow,
  getOneRowOrThrow,
  toOneRowQResult,
} from "@flowblade/core/datasource";
import {
  DuckdbDatasource,
  type DuckdbPriority,
  getConnectionLifecycle,
  isInConnectionTransaction,
  withConnectionLock,
} from "@flowblade/source-duckdb";
import { sql as sqlTag } from "@flowblade/sql-tag";
import type { Logger } from "@logtape/logtape";
import { customAlphabet } from "nanoid/non-secure";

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
import type { Table } from "../objects/table.ts";
import { createRandomTable } from "../table/create-random-table.ts";
import { getErrorMessage } from "../utils/get-error-message.ts";
import { isInTransaction } from "../utils/is-in-transaction.ts";
import { raceAbort } from "../utils/race-abort.ts";
import { waitForDrop } from "../utils/wait-for-drop.ts";
import { withNewConnection } from "../utils/with-new-connection.ts";
import { hasDuckdbIdentifierCharacters } from "../validation/core/is-duckdb-valid-identifier.ts";
import {
  type CrossQueryBuilder,
  createCrossQueryBuilder,
  type CrossQueryStatement,
  type CrossQueryStatementEngine,
  type CrossQueryStatementInternals,
  getStatementInternals,
} from "./cross-query-statement.ts";
import {
  type CacheEntry,
  createCacheKey,
  type CrossQueryCallCacheOptions,
  type CrossQueryCacheEntryInfo,
  type CrossQueryDuration,
  type CrossQueryInvalidateParams,
  MaterializationCache,
  type NormalizedCacheOptions,
  normalizeCacheOptions,
  parseDuration,
} from "./materialization-cache.ts";
import { createReleasableStream } from "./releasable-stream.ts";
import {
  getCurrentConnection,
  hasConnection,
  type RunConnection,
  takeConnection,
} from "./run-connection.ts";
import { ScratchDatabases } from "./scratch-databases.ts";
import {
  attachSharedFile,
  type FileAttachment,
} from "./shared-file-attachment.ts";
import type {
  CrossQueryCloseOptions,
  CrossQueryContext,
  CrossQueryDefaultOptions,
  CrossQueryOneOrThrowOptions,
  CrossQueryOptions,
  CrossQueryOrThrowOptions,
  CrossQueryParams,
  CrossQuerySource,
  CrossQuerySources,
  CrossQueryStorage,
  CrossQueryStreamOptions,
  CrossQueryWithTablesParams,
} from "./types.ts";

type Target = { database?: string; schema?: string };

type Item = {
  alias: string;
  source: CrossQuerySource;
  /** Replaced by the cached table when there is one. */
  table: Table;
  /** Set when the table can be shared with other runs. */
  cache?: {
    /** Shares the loads in progress only, the table isn't kept. */
    isDedupe: boolean;
    options: NormalizedCacheOptions;
    key: string;
    /** Set when the call has a ttl: older tables are not reused. */
    maxAgeMs?: number;
  };
  /** Set when the table comes from the cache, and must be given back. */
  entry?: CacheEntry<LoadResult>;
  /** The call has a timeout: the default one of the source doesn't apply. */
  hasTimeout: boolean;
  /** How the table was obtained, set once loaded. */
  origin?: MaterializationOrigin;
  /** Time to attach its scratch database, when it was created for it. */
  attachMs?: number;
};

type RunOptions = {
  /** To wait for a connection of the manager, the one of `duckdb` by default. */
  priority?: DuckdbPriority | undefined;
  /** Might never be read: closed with the callback holding the connection. */
  isStream?: boolean;
};

/** A run in progress, with the connection it holds until `end()`. */
type Run = {
  connection: RunConnection;
  /**
   * The signal of the caller, also aborted when the `DuckdbConnectionManager`
   * takes its connection back: the tables must be dropped before.
   */
  callerSignal: AbortSignal | undefined;
  /** Same, also aborted by `close()`. */
  signal: AbortSignal;
  /** The steps done so far, also the ones of a run that fails. */
  spans: QMetaSpan[];
  /** Give the connection back, once the tables are dropped. */
  end: (options?: ReleaseOptions) => Promise<void>;
};

type MaterializeOptions = {
  /**
   * Give the tables back when `close()` aborts the runs. Not needed when the
   * run releases them itself (ie: a statement opened by an export).
   * @default true
   */
  releaseOnClose?: boolean;
  /** The timeout of the call, or its default: only to know there is one. */
  timeout?: number | undefined;
};

/**
 * How the load of an item ends: only the ones with the same timeout and the
 * same abort strategy are shared. The calls waiting for a load get its failure,
 * and the last one to give up aborts it, with the strategy of the first one.
 */
const getLoadPolicy = ({ source, hasTimeout }: Item): string => {
  const { timeout, inflightQueryAbortStrategy: strategy } =
    source.streamOptions ?? {};
  const fallback = hasTimeout ? "call" : "default";
  return [
    typeof timeout === "number" ? timeout : fallback,
    typeof strategy === "string" ? strategy : "default",
  ].join(":");
};

/**
 * The timeout of a `CrossQuery` call is in its signal, and covers everything:
 * it replaces the default timeouts of the datasources running it.
 */
const toInnerTimeout = (
  callTimeout: number | undefined
): { timeout?: number } =>
  callTimeout === undefined ? {} : { timeout: Infinity };

/**
 * Call `onRow` each time a row is asked for, ie: once the previous one came. Not
 * a generator: it would add a promise per row.
 */
const tapRows = <TRow>(
  rows: AsyncIterable<TRow>,
  onRow: () => void
): AsyncIterableIterator<TRow> => {
  const iterator = rows[Symbol.asyncIterator]();
  const tapped: AsyncIterableIterator<TRow> = {
    [Symbol.asyncIterator]: () => tapped,
    next: () => {
      onRow();
      return iterator.next();
    },
    return: async (value) =>
      (await iterator.return?.(value)) ?? { done: true, value: undefined },
  };
  return tapped;
};

type MaterializationOrigin = NonNullable<QMetaMaterializationSpan["origin"]>;

type Materialized<out TSources extends CrossQuerySources> = {
  context: CrossQueryContext<TSources>;
  /** Includes both the caller's signal and the `CrossQuery` shutdown signal. */
  signal: AbortSignal;
  /** The steps done to materialize: attach and one span per source. */
  spans: QMetaSpan[];
  /** To call what might use the connection of the run, ie: a user callback. */
  runInContext: RunConnection["runInContext"];
  runCallback: RunConnection["runCallback"];
  /** Drop or give back the tables, returns the span of the step. */
  release: (options?: ReleaseOptions) => Promise<QMetaSpan>;
};

type ReleaseOptions = {
  /**
   * Don't wait long for the drop of the tables, as when the signal is aborted:
   * the stream was left unread.
   */
  isAborted?: boolean;
};

const getCacheOrigin = (params: {
  isDedupe: boolean;
  loadedHere: boolean;
  hit: boolean;
  /** Invalidated while loading: used by the call, dropped afterwards. */
  retired: boolean;
}): MaterializationOrigin => {
  if (params.loadedHere) {
    return params.retired ? "loaded" : "cache-miss";
  }
  if (params.isDedupe) {
    return "deduped";
  }
  return params.hit ? "cache-hit" : "cache-shared";
};

let datasourceCount = 0;
const datasourceIds = new WeakMap<object, number>();

/** Same id for the same datasource instance only. */
const getDatasourceId = (datasource: object): number => {
  let id = datasourceIds.get(datasource);
  if (id === undefined) {
    datasourceCount++;
    id = datasourceCount;
    datasourceIds.set(datasource, id);
  }
  return id;
};

const summarizeOrigins = (items: Item[]): string => {
  const counts = new Map<string, number>();
  for (const { origin = "loaded" } of items) {
    counts.set(origin, (counts.get(origin) ?? 0) + 1);
  }
  return [...counts].map(([origin, count]) => `${count} ${origin}`).join(", ");
};

/**
 * The abort reason of a failed call, if any: the one of its `signal`, or of a
 * source aborted on its own (ie: by the default timeout of its datasource).
 */
const getAbortReason = (
  error: unknown,
  signal: AbortSignal | undefined
): { reason: unknown } | undefined => {
  if (signal?.aborted === true) {
    return { reason: signal.reason };
  }
  let current = error;
  // bounded: a cause chain can be circular
  for (let depth = 0; depth < 10 && current instanceof Error; depth++) {
    if (current instanceof QErrors.Aborted) {
      return { reason: current.cause ?? current };
    }
    current = current.cause;
  }
  return undefined;
};

/**
 * The `QResult` error of a failed call: "ABORTED" with the abort reason as
 * `cause` when aborted (like the datasources do), else "QUERY_FAILED".
 */
const createFailedResult = (
  error: unknown,
  signal: AbortSignal | undefined,
  meta: QMeta
) => {
  const abort = getAbortReason(error, signal);
  return createQResultError(
    {
      message: getErrorMessage(error),
      code: abort === undefined ? "QUERY_FAILED" : "ABORTED",
      cause: abort === undefined ? error : abort.reason,
    },
    meta
  );
};

/** Add the time of a wait for the manager to the spans, also when it fails. */
const measureAcquire = async <T>(
  spans: QMetaSpan[],
  wait: Promise<T>
): Promise<T> => {
  const start = Date.now();
  try {
    return await wait;
  } finally {
    spans.push({
      type: "cross-query:acquire",
      timeMs: Date.now() - start,
      affectedRows: 0,
    });
  }
};

/**
 * The `[alias, source]` pairs of the sources.
 * @throws {Error} If there is no source.
 * @throws {Error} If a source alias has other characters than alphanumeric ones and underscores.
 */
const getSourceEntries = (
  sources: CrossQuerySources
): [string, CrossQuerySource][] => {
  const entries = Object.entries(sources);
  if (entries.length === 0) {
    throw new Error("At least one source is required");
  }
  for (const [alias] of entries) {
    // part of the name of a table: a reserved keyword is fine
    if (!hasDuckdbIdentifierCharacters(alias)) {
      throw new Error(
        `Invalid source alias '${alias}', only alphanumeric characters and underscores are allowed`
      );
    }
  }
  return entries;
};

/**
 * The `materialization` spans of the items that were loaded (the ones with a
 * result).
 */
const toMaterializationSpans = (
  items: readonly Item[],
  results: readonly (LoadResult | undefined)[]
): QMetaSpan[] =>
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

/** Time given to the calls in progress by `close({ graceful: true })`. */
const DEFAULT_GRACEFUL_CLOSE_TIMEOUT = "2s";

/** Time the consumer of a `stream()` can take between two reads. */
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 60_000;

/**
 * Check the `idleTimeoutMs` of a stream, unless it's not set.
 *
 * @throws {RangeError} If it isn't a positive number, or if the connection would close the stream first.
 */
const assertValidIdleTimeout = (
  idleTimeoutMs: number | undefined,
  dsDuck: DuckdbDatasource
): void => {
  if (idleTimeoutMs === undefined) {
    return;
  }
  if (!(idleTimeoutMs > 0)) {
    throw new RangeError("idleTimeoutMs must be a positive number");
  }
  const maxMs = dsDuck.getIdleTimeoutMs();
  if (maxMs !== undefined && idleTimeoutMs > maxMs) {
    throw new RangeError(
      `idleTimeoutMs (${idleTimeoutMs}) can't be longer than the one of the DuckDB connection (${maxMs}), which would close the stream first: raise it in the DuckdbDatasource or the DuckdbConnectionManager`
    );
  }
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
 * const cross = new CrossQuery({
 *   duckdb: dsDuck,
 *   storage: { directory: "/data/scratch" },
 * });
 *
 * const statement = cross.queryBuilder
 *   .with({
 *     users: kyselySource(dsPg, {
 *       query: (qb) => qb.selectFrom("user").select(["id", "name"]),
 *       schema: z.strictObject({ id: z.int32(), name: z.string() }),
 *     }),
 *     orders: kyselySource(dsMssql, {
 *       query: (qb) => qb.selectFrom("order").select(["user_id", "total"]),
 *       schema: z.strictObject({ user_id: z.int32(), total: z.number() }),
 *     }),
 *   })
 *   .sql(({ ref }) => sql<{ name: string; total: number }>`
 *     SELECT u.name, sum(o.total) AS total
 *     FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
 *     GROUP BY 1`);
 *
 * const { data, error } = await cross.query(statement);
 * ```
 *
 * @example
 * ```typescript
 * // Up to 2 DuckDB queries at the same time, while the sources of up to 16 calls
 * // load
 * const manager = new DuckdbConnectionManager({ instance, maxConnections: 2 });
 * const cross = new CrossQuery({
 *   duckdb: new DuckdbDatasource({ connection: manager }),
 * });
 *
 * await cross.query(statement, { priority: "high" });
 * ```
 */
export class CrossQuery implements DatasourceInterface {
  readonly #dsDuck: DuckdbDatasource;
  readonly #storage: CrossQueryStorage;
  /** Set with the `directory` storage. */
  readonly #scratch: ScratchDatabases | undefined;
  readonly #strategy: LoadStrategy;
  readonly #concurrency: number;
  readonly #logger: Logger;
  /** Ttl of the cached sources that have none. */
  readonly #defaultTtl: CrossQueryDuration | undefined;
  readonly #defaultOptions: CrossQueryDefaultOptions;
  /** Interval (ms) pruning the expired tables, if any. */
  readonly #pruneIntervalMs: number | undefined;
  /** Checkpoint the in-memory tables of the cached sources. */
  readonly #compressCache: boolean;
  #pruneTimer: ReturnType<typeof setInterval> | undefined;
  readonly #cache = new MaterializationCache<LoadResult>(async (table) => {
    await this.#dropTable(table);
  });
  /** Loads in progress of the sources without cache, when deduplicated. */
  readonly #dedupe: MaterializationCache<LoadResult> | undefined;
  /** What the statements use to run, see `queryBuilder`. */
  readonly #engine: CrossQueryStatementEngine = {
    owner: this,
    /**
     * Materialize the sources and build the query of a statement.
     * @throws {QErrors.QueryFailed} If a source can't be materialized.
     * @throws {QErrors.Aborted} If aborted with `signal`.
     * @throws {unknown} The error of the `sql` callback, after releasing the tables.
     */
    open: async (internals, { signal, timeout, priority }) => {
      const materialized = await this.#materializeOrThrow(
        internals.sources,
        signal,
        internals.cache,
        { releaseOnClose: false, timeout, priority }
      );
      try {
        const { ref, tables } = materialized.context;
        const { runInContext } = materialized;
        const query = await runInContext(() => internals.sql({ ref, tables }));
        materialized.signal.throwIfAborted();
        return {
          sql: query,
          signal: materialized.signal,
          runInContext,
          release: async () => {
            await materialized.release();
          },
        };
      } catch (error) {
        await materialized.release();
        throw error;
      }
    },
  };
  #target: Promise<Target> | undefined;
  #attachedFile: FileAttachment | undefined;
  #activeRuns = 0;
  #isClosedWithConnection = false;
  /** Where the tables are, to clean up without a connection of the manager. */
  #instance: DuckDBInstance | undefined;
  #isClosing = false;
  #closePromise: Promise<void> | undefined;
  /** Aborted by a closing `close()`, stops the runs in progress. */
  #closeController = new AbortController();
  readonly #idleWaiters: (() => void)[] = [];
  /** Drops in progress of the tables of the calls. */
  readonly #drops = new Set<Promise<unknown>>();
  /** Releases of the runs that hold materialized tables. */
  readonly #heldReleases = new Set<() => Promise<QMetaSpan>>();

  /**
   * Register a run in progress.
   * @throws {Error} If the CrossQuery is closing.
   */
  readonly #beginRun = (): (() => void) => {
    if (this.#isClosing) {
      throw new Error("CrossQuery is closing");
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

  readonly #waitIdle = async (): Promise<void> => {
    if (this.#activeRuns === 0) {
      return;
    }
    const idle = Promise.withResolvers<undefined>();
    this.#idleWaiters.push(() => idle.resolve(undefined));
    await idle.promise;
  };

  /**
   * @throws {Error} If `concurrency`, the storage directory, the
   *   database/schema target name, the default cache TTL or a default timeout is
   *   invalid.
   */
  constructor(params: CrossQueryParams) {
    const { duckdb, storage = "memory", strategy, concurrency = 1 } = params;
    assertPositiveInteger(concurrency, "concurrency");
    assertValidDefaultTimeouts(params.defaultOptions);
    if (storage !== "memory" && "database" in storage) {
      const invalid = getInvalidMaterializationTarget(storage);
      if (invalid !== null) {
        throw new Error(invalid);
      }
    }
    this.#dsDuck = toDuckdbDatasource(duckdb);
    assertValidIdleTimeout(
      params.defaultOptions?.stream?.idleTimeoutMs,
      this.#dsDuck
    );
    this.#storage = storage;
    this.#strategy = strategy ?? new ChunkAppenderStrategy();
    this.#concurrency = concurrency;
    this.#dedupe =
      params.dedupeConcurrentLoads === true
        ? new MaterializationCache<LoadResult>(
            async (table) => {
              await this.#dropTable(table);
            },
            { keep: false }
          )
        : undefined;
    this.#logger = params.logger ?? sqlduckDefaultLogtapeLogger;
    this.#scratch =
      storage !== "memory" && "directory" in storage
        ? new ScratchDatabases({
            directory: storage.directory,
            logger: this.#logger,
          })
        : undefined;
    if (params.cache?.ttl !== undefined) {
      // fail early on an invalid ttl
      parseDuration(params.cache.ttl);
    }
    this.#defaultTtl = params.cache?.ttl;
    this.#compressCache = params.cache?.memory?.compress ?? false;
    if (params.cache?.pruneInterval !== undefined) {
      // fail early on an invalid interval
      this.#pruneIntervalMs = parseDuration(
        params.cache.pruneInterval,
        "cache pruneInterval"
      );
    }
    this.#defaultOptions = params.defaultOptions ?? {};
  }

  /**
   * Close the instance with its connection, when built on the one of a
   * `ds.withConnection()` callback: its cached tables and its file belong to
   * the DuckDB instance, they would stay there.
   *
   * Done by the first run, not by the constructor: an app can build the
   * instance when its connection isn't open yet (ie: during `next build`).
   */
  readonly #closeWithConnection = (): void => {
    if (!this.#dsDuck.hasOwnConnection()) {
      // built on the manager: it outlives the connections
      return;
    }
    const { closeSignal, endSignal, track } = getConnectionLifecycle(
      this.#dsDuck.getConnection()
    );
    const closeOnce = async (): Promise<void> => {
      try {
        // the calls not awaited end first, unless the manager is closing
        if (closeSignal?.aborted !== true) {
          await this.#waitIdle();
        }
        await this.close();
      } catch (error) {
        this.#logger.warn(
          "cross-query: could not close with the connection: {errorMessage}",
          { errorMessage: getErrorMessage(error) }
        );
      }
    };
    if (endSignal?.aborted === true || closeSignal?.aborted === true) {
      // a run not awaited by the callback, starting after its end
      void track(closeOnce());
      return;
    }
    if (this.#isClosedWithConnection) {
      return;
    }
    this.#isClosedWithConnection = true;
    for (const signal of [endSignal, closeSignal]) {
      signal?.addEventListener(
        "abort",
        () => {
          void track(closeOnce());
        },
        { once: true }
      );
    }
  };

  /**
   * Drop a table, with its scratch database when it has one. An aborted call
   * might not wait for it, see `#settleDrops`.
   */
  readonly #dropTable = async (table: Table): Promise<boolean> => {
    const drop =
      this.#scratch !== undefined && table.databaseName !== undefined
        ? this.#scratch.remove(table.databaseName, this.#instance)
        : dropTableQuietly(this.#dsDuck, table, {
            logger: this.#logger,
            instance: this.#instance,
          });
    this.#drops.add(drop);
    try {
      return await drop;
    } finally {
      this.#drops.delete(drop);
    }
  };

  /**
   * The DuckDB connection used to materialize and query the sources.
   *
   * @throws {Error} With a `DuckdbConnectionManager`, outside of a `ds.withConnection()` callback: each call has its own connection.
   */
  getConnection = (): DuckDBConnection => this.#dsDuck.getConnection();

  /**
   * Builds the statements to run with `query()`, `stream()`... or to export
   * with the `QueryExporter` (`source`). Building does nothing until the
   * statement is run, and a statement can only be run by the `CrossQuery` that
   * built it.
   *
   * @example
   * ```typescript
   * const statement = cross.queryBuilder
   *   .with({ users, orders })
   *   .sql(({ ref }) => sql<{ name: string; total: number }>`
   *     SELECT u.name, sum(o.total) AS total
   *     FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
   *     GROUP BY 1`);
   *
   * const { data, error } = await cross.query(statement, { signal });
   * ```
   */
  readonly queryBuilder: CrossQueryBuilder = createCrossQueryBuilder(
    this.#engine
  );

  /**
   * Materialize the sources of the statement, run its DuckDB query on the
   * tables, then drop the tables (best effort), whatever the outcome.
   *
   * Like the other datasources, it never throws: a failed source or query is
   * returned as a `QResult` error (code "QUERY_FAILED", or "ABORTED" with the
   * abort reason as `cause` when aborted with `signal` or by the `timeout`,
   * which covers the sources and the DuckDB query). The meta of the result has
   * a `materialization` span per source.
   *
   * @example
   * ```typescript
   * const { data, error, meta } = await cross.query(statement, { signal });
   * if (error) {
   *   // "QUERY_FAILED" or "ABORTED", the tables are already dropped
   * } else {
   *   meta.getSpansByType("materialization"); // one span per source
   * }
   * ```
   */
  query = async <TData extends unknown[]>(
    statement: CrossQueryStatement<TData>,
    options?: CrossQueryOptions
  ): AsyncQResult<TData, QueryQError> => {
    const { name } = options ?? {};
    const timeout = options?.timeout ?? this.#defaultOptions.query?.timeout;
    let internals: CrossQueryStatementInternals;
    let signal: AbortSignal | undefined;
    try {
      internals = this.#getInternals(statement);
      signal = createQuerySignal({ options, defaultTimeout: timeout });
    } catch (error) {
      return createFailedResult(error, undefined, new QMeta({}));
    }
    return (await this.#runQuery({
      sources: internals.sources,
      cache: internals.cache,
      signal,
      timeout,
      priority: options?.priority,
      run: async ({ dsDuck, ref, tables, signal: runSignal }) =>
        await dsDuck.query(await internals.sql({ ref, tables }), {
          ...(name === undefined ? {} : { name }),
          ...(runSignal === undefined ? {} : { signal: runSignal }),
          ...toInnerTimeout(timeout),
        }),
    })) as Awaited<AsyncQResult<TData, QueryQError>>;
  };

  /**
   * Same as `query()`, returning the rows (and the meta) directly and
   * throwing when it fails: `QErrors.QueryFailed`, or `QErrors.Aborted` when
   * aborted with `signal`, unless replaced with an `onError` factory (per
   * call, or `defaultOptions.queryOrThrow` of the `CrossQuery`).
   */
  queryOrThrow = async <TData extends unknown[]>(
    statement: CrossQueryStatement<TData>,
    options?: CrossQueryOrThrowOptions
  ): Promise<{ data: TData; meta: QMeta }> => {
    const result = await this.query<TData>(statement, options);
    return {
      data: getDataOrThrow(result, {
        onError: options?.onError ?? this.#defaultOptions.queryOrThrow?.onError,
      }),
      meta: result.meta,
    };
  };

  /**
   * Same as `query()` for a statement returning at most one row: the row, or
   * `null` when there is none. More than one row is an error
   * (`TOO_MANY_RESULTS`).
   */
  queryOne = async <TData extends unknown[]>(
    statement: CrossQueryStatement<TData>,
    options?: CrossQueryOptions
  ): AsyncQResult<TData[number] | null, QueryOneQError> =>
    toOneRowQResult(await this.query<TData>(statement, options));

  /**
   * Same as `queryOne()`, returning the row directly and throwing when it
   * fails, when there is no row (unless `defaultValue` is set) or more than
   * one. The errors can be replaced with the `onError`, `onNoResult` and
   * `onTooManyResults` factories (per call, or `defaultOptions.queryOneOrThrow`
   * of the `CrossQuery`).
   */
  queryOneOrThrow = async <TData extends unknown[], TDefault = never>(
    statement: CrossQueryStatement<TData>,
    options?: CrossQueryOneOrThrowOptions<TDefault>
  ): Promise<{ data: TData[number] | TDefault; meta: QMeta }> => {
    const result = await this.queryOne<TData>(statement, options);
    return {
      data: getOneRowOrThrow(
        result,
        options,
        this.#defaultOptions.queryOneOrThrow
      ),
      meta: result.meta,
    };
  };

  /**
   * Same as `query()`, but streams the rows of the DuckDB query instead of
   * returning them all: the sources are materialized when the iteration
   * starts, and the tables are dropped (best effort) once the iteration ends,
   * whatever the outcome (completion, `break` or error).
   *
   * Like the datasources `stream()`, failures are thrown while iterating: a
   * `QErrors.QueryFailed` when a source can't be materialized, a
   * `QErrors.Aborted` when source materialization is aborted with `signal`, or
   * the error of the DuckDB stream.
   *
   * The DuckDB connection is busy until the iteration ends: don't run another
   * query on it in the loop. With a `DuckdbConnectionManager`, a query in the
   * loop uses another connection. When the consumer stops reading, the stream is
   * closed and the tables are dropped after `idleTimeoutMs` (60 seconds by
   * default), or as soon as it's aborted (`signal`, `timeout`, `close()`).
   *
   * @yields Each row of the DuckDB query.
   * @throws {QErrors.QueryFailed} If a source can't be materialized, or no connection is available in time.
   * @throws {QErrors.Aborted} If aborted with `signal`, or left unread for longer than `idleTimeoutMs`.
   * @throws {RangeError} If `timeout` or `idleTimeoutMs` is invalid, or `idleTimeoutMs` longer than the one of the connection.
   *
   * @example
   * ```typescript
   * for await (const row of cross.stream(statement, { signal })) {
   *   console.log(row);
   * }
   * ```
   */
  async *stream<TData extends unknown[]>(
    statement: CrossQueryStatement<TData>,
    options?: CrossQueryStreamOptions
  ): AsyncIterableIterator<TData[number]> {
    const { name, chunkSize } = options ?? {};
    const internals = this.#getInternals(statement);
    const timeout = options?.timeout ?? this.#defaultOptions.stream?.timeout;
    const signal = createQuerySignal({ options, defaultTimeout: timeout });
    const defaults = this.#defaultOptions.stream;
    const idleTimeoutMs =
      options?.idleTimeoutMs ??
      defaults?.idleTimeoutMs ??
      DEFAULT_STREAM_IDLE_TIMEOUT_MS;
    assertValidIdleTimeout(options?.idleTimeoutMs, this.#dsDuck);
    const materialized = await this.#materializeOrThrow(
      internals.sources,
      signal,
      internals.cache,
      { timeout, priority: options?.priority, isStream: true }
    );
    try {
      const { ref, tables, dsDuck } = materialized.context;
      const { runInContext } = materialized;
      const query = await runInContext(() => internals.sql({ ref, tables }));
      // The default timeout of the datasource has to be known here, to release
      // a paused stream
      const streamSignal =
        createQuerySignal({
          options: { signal: materialized.signal },
          defaultTimeout:
            timeout === undefined
              ? dsDuck.getDefaultStreamTimeout()
              : undefined,
        }) ?? materialized.signal;
      const stream = runInContext(() =>
        createReleasableStream({
          createRows: (rowsSignal) =>
            dsDuck.stream<TData>(query, {
              ...(name === undefined ? {} : { name }),
              signal: rowsSignal,
              ...(chunkSize === undefined ? {} : { chunkSize }),
              timeout: Infinity,
            }),
          idleTimeoutMs,
          signal: streamSignal,
          release: async (isAborted) => {
            this.#heldReleases.delete(stream.close);
            return await materialized.release({ isAborted });
          },
          onIdleTimeout: () => {
            this.#logger.warn(
              'Stream "{queryName}" left unread for {idleTimeoutMs}ms, releasing its tables',
              { queryName: name ?? "anonymous", idleTimeoutMs }
            );
          },
        })
      );
      // from now on `close()` ends the stream: the DuckDB result has to be
      // closed first, the tables can't be dropped on a busy connection
      this.#heldReleases.delete(materialized.release);
      this.#heldReleases.add(stream.close);
      yield* stream.iterate();
    } finally {
      await materialized.release();
    }
  }

  /**
   * Escape hatch for what a single statement can't do (several DuckDB queries
   * on the same tables, a transaction, your own result...): materialize the
   * sources, give the tables to `run`, then drop them whatever the outcome.
   *
   * Like `stream()` and the exports, it throws: `QErrors.QueryFailed` when a
   * source can't be materialized, `QErrors.Aborted` when aborted with
   * `signal`, or what `run` throws.
   *
   * @example
   * ```typescript
   * const result = await cross.withTables(
   *   { sources: { users, orders }, signal },
   *   async ({ dsDuck, ref }) => {
   *     const totals = await dsDuck.queryOrThrow(sql`SELECT ... FROM ${ref.users}`);
   *     const top = await dsDuck.queryOrThrow(sql`SELECT ... FROM ${ref.orders}`);
   *     return { totals: totals.data, top: top.data };
   *   }
   * );
   * ```
   */
  withTables = async <TSources extends CrossQuerySources, TResult>(
    params: CrossQueryWithTablesParams<TSources>,
    run: (context: CrossQueryContext<TSources>) => Promise<TResult> | TResult
  ): Promise<TResult> => {
    const materialized = await this.#materializeOrThrow(
      params.sources,
      params.signal,
      params.cache,
      { priority: params.priority }
    );
    try {
      const { context, runCallback } = materialized;
      return await runCallback(() => run(context));
    } finally {
      await materialized.release();
    }
  };

  /**
   * The materialized tables kept for the sources with a `cache` option.
   *
   * They live in the process (and in the storage of the `CrossQuery`):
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
     * @throws {Error} If neither `tags` nor `namespace` is provided.
     */
    invalidate: (params: CrossQueryInvalidateParams): number =>
      this.#cache.invalidate(params),
    /**
     * Drop the expired tables.
     * @returns The number of pruned entries.
     */
    prune: (): number => this.#cache.prune(),
    /**
     * Drop all the cached tables; unavailable inside a connection transaction.
     * @throws {Error} If called inside a connection transaction.
     */
    clear: async (): Promise<void> => {
      if (isInTransaction(this.#dsDuck)) {
        throw new Error(
          "CrossQuery cache cannot be cleared inside a transaction"
        );
      }
      await this.#cache.clear();
    },
    /** Number of cached tables that can be served. */
    size: (): number => this.#cache.size,
    /**
     * The cached tables that can be served, with their `expiresAt` (end of
     * their `ttl`), `tags` and `namespace`. Expired tables are listed until
     * they are pruned or loaded again.
     */
    entries: (): CrossQueryCacheEntryInfo[] =>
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
   * Close the `CrossQuery`: abort the calls in progress, drop the cached
   * tables with their temporary databases (`storage: { directory }`), then
   * detach the database file attached by the `CrossQuery` (`storage: { file }`),
   * the file itself is kept.
   *
   * It closes immediately by default: the calls in progress are aborted (their
   * `signal` is aborted, `query()` returns an error, `stream()` and the exports
   * throw) and their tables dropped. Use `graceful` to let them finish first,
   * they are aborted once the `timeout` (2 seconds by default) is over.
   *
   * New calls are rejected while closing.
   *
   * @throws {unknown} If detaching the database fails.
   *
   * @example
   * ```typescript
   * await cross.close(); // immediately
   * await cross.close({ graceful: true }); // wait up to 2 seconds
   * await cross.close({ graceful: { timeout: "10s" } });
   * ```
   */
  close = async (options?: CrossQueryCloseOptions): Promise<void> => {
    if (this.#closePromise !== undefined) {
      await this.#closePromise;
      return;
    }
    const { graceful = false } = options ?? {};
    const timeoutMs =
      graceful === false
        ? undefined
        : parseDuration(
            (graceful === true ? undefined : graceful.timeout) ??
              DEFAULT_GRACEFUL_CLOSE_TIMEOUT
          );
    this.#isClosing = true;
    this.#stopPruneTimer();
    const closing = (async () => {
      if (timeoutMs !== undefined && this.#activeRuns > 0) {
        await this.#waitIdleWithin(timeoutMs);
      }
      await this.#abortRuns();
      // an attachment in progress sets the alias when done: wait for it, or the
      // file would stay attached
      const attaching = this.#target;
      await this.#cache.clear();
      await this.#dedupe?.clear();
      await this.#settleDrops();
      await this.#scratch?.close();
      await attaching?.catch(() => undefined);
      await this.#attachedFile?.release();
      this.#attachedFile = undefined;
      this.#target = undefined;
    })();
    this.#closePromise = closing;
    try {
      await closing;
    } finally {
      this.#closePromise = undefined;
      this.#isClosing = false;
      this.#closeController = new AbortController();
    }
  };

  /**
   * Same as `close()`, for `await using`.
   *
   * @example
   * ```typescript
   * await using cross = new CrossQuery({ duckdb: dsDuck });
   *
   * const { data } = await cross.query(statement);
   * // closed at the end of the block, also when it throws
   * ```
   */
  [Symbol.asyncDispose] = async (): Promise<void> => {
    await this.close();
  };

  /**
   * Start the timer pruning the expired tables (once cached tables exist).
   */
  readonly #startPruneTimer = (): void => {
    if (this.#pruneIntervalMs === undefined || this.#pruneTimer !== undefined) {
      return;
    }
    this.#pruneTimer = setInterval(() => {
      try {
        this.#cache.prune();
      } catch (error) {
        this.#logger.warn("cross-query: pruning the cache failed", { error });
      }
    }, this.#pruneIntervalMs);
    // never keep the process alive for a cleanup
    this.#pruneTimer.unref();
  };

  readonly #stopPruneTimer = (): void => {
    clearInterval(this.#pruneTimer);
    this.#pruneTimer = undefined;
  };

  readonly #waitIdleWithin = async (timeoutMs: number): Promise<void> => {
    const timeout = Promise.withResolvers<undefined>();
    const timer = setTimeout(() => timeout.resolve(undefined), timeoutMs);
    try {
      await Promise.race([this.#waitIdle(), timeout.promise]);
    } finally {
      clearTimeout(timer);
    }
  };

  /**
   * Abort the runs in progress, release the tables of the ones that already
   * materialized (they may be waiting on a consumer that will never come) and
   * wait for the others to give up.
   */
  readonly #abortRuns = async (): Promise<void> => {
    if (this.#activeRuns === 0) {
      return;
    }
    this.#closeController.abort(new Error("CrossQuery closed"));
    await Promise.allSettled(
      [...this.#heldReleases].map(async (release) => await release())
    );
    await this.#waitIdle();
  };

  /**
   * Register a run and get its connection: the one of the datasource, or a new
   * one of its `DuckdbConnectionManager`. The wait can be aborted by `signal`
   * and by `close()`.
   *
   * @throws {Error} If the CrossQuery is closing.
   * @throws {unknown} The abort reason, or the error of the manager (ie: a `DuckdbAcquireTimeoutError`).
   */
  readonly #startRun = async (
    signal: AbortSignal | undefined,
    { priority, isStream }: RunOptions,
    /** Receives the steps of the run, also when it fails. */
    spans: QMetaSpan[]
  ): Promise<Run> => {
    const endRun = this.#beginRun();
    let connection: RunConnection | undefined;
    try {
      const closing = this.#closeController.signal;
      connection = hasConnection(this.#dsDuck)
        ? getCurrentConnection(this.#dsDuck)
        : await measureAcquire(
            spans,
            takeConnection(this.#dsDuck, {
              ...(priority === undefined ? {} : { priority }),
              signal: combineSignals(signal, closing) ?? closing,
            })
          );
      const duckdb = connection.dsDuck.getConnection();
      this.#instance = duckdb.instance;
      this.#closeWithConnection();
      const { closeSignal, endSignal, giveBack } = connection;
      const callerSignal = combineSignals(
        combineSignals(signal, closeSignal),
        // a stream might never be read, the end of the callback closes it
        isStream === true ? endSignal : undefined
      );
      const runSignal = combineSignals(callerSignal, closing) ?? closing;
      // `ds.withConnection()` waits for the tables to be dropped
      const ended = Promise.withResolvers<undefined>();
      void getConnectionLifecycle(duckdb).track(ended.promise);
      return {
        connection,
        callerSignal,
        signal: runSignal,
        spans,
        end: async (options) => {
          ended.resolve(undefined);
          try {
            await giveBack(options?.isAborted === true || runSignal.aborted);
          } finally {
            endRun();
          }
        },
      };
    } catch (error) {
      // never kept by a run that doesn't start
      await connection?.giveBack(true);
      endRun();
      throw error;
    }
  };

  readonly #runQuery = async <
    TSources extends CrossQuerySources,
    TData extends unknown[],
  >(params: {
    sources: TSources;
    cache: CrossQueryCallCacheOptions | undefined;
    signal: AbortSignal | undefined;
    timeout: number | undefined;
    priority: DuckdbPriority | undefined;
    run: (
      context: CrossQueryContext<TSources>
    ) => AsyncQResult<TData, QueryQError>;
  }): AsyncQResult<TData, QueryQError> => {
    const { sources, run, cache, timeout, priority } = params;
    let { signal } = params;
    // the steps done before a failure
    const spans: QMetaSpan[] = [];
    let materialized: Materialized<TSources>;
    try {
      const started = await this.#startRun(signal, { priority }, spans);
      signal = started.callerSignal;
      materialized = await this.#materialize(started, sources, cache, {
        timeout,
      });
    } catch (error) {
      return createFailedResult(error, signal, new QMeta({ spans }));
    }
    let result: Awaited<AsyncQResult<TData, QueryQError>>;
    try {
      const { context, runInContext } = materialized;
      result = await runInContext(async () => await run(context));
    } catch (error) {
      // the callback threw instead of returning a result: still never throws
      const meta = new QMeta({});
      for (const span of materialized.spans) {
        meta.addSpan(span);
      }
      meta.addSpan(await materialized.release());
      return createFailedResult(error, signal, meta);
    }
    // prepend in reverse to keep the order of the steps
    for (const span of materialized.spans.toReversed()) {
      result.meta.prependSpan(span);
    }
    result.meta.addSpan(await materialized.release());
    return result;
  };

  /**
   * Read the internals of a statement built by this instance.
   * @throws {Error} If the statement wasn't built with `queryBuilder`.
   * @throws {Error} If the statement was built by another CrossQuery instance.
   */
  readonly #getInternals = (
    statement: unknown
  ): CrossQueryStatementInternals => {
    const internals = getStatementInternals(statement);
    if (internals === undefined) {
      throw new Error(
        "Expected a statement built with cross.queryBuilder.with(...).sql(...)"
      );
    }
    if (internals.engine.owner !== this) {
      throw new Error(
        "The statement was built by another CrossQuery instance, build it with the queryBuilder of the one running it"
      );
    }
    return internals;
  };

  /**
   * Materialize the sources, throwing the errors of the datasources
   * (`QErrors.QueryFailed`, or `QErrors.Aborted` when aborted with `signal`).
   * @throws {QErrors.Aborted} If `signal` is aborted.
   * @throws {QErrors.QueryFailed} If materializing the sources fails otherwise.
   */
  readonly #materializeOrThrow = async <TSources extends CrossQuerySources>(
    sources: TSources,
    signal: AbortSignal | undefined,
    callCache: CrossQueryCallCacheOptions | undefined,
    options: MaterializeOptions & RunOptions
  ): Promise<Materialized<TSources>> => {
    let runSignal = signal;
    try {
      const started = await this.#startRun(signal, options, []);
      runSignal = started.callerSignal;
      return await this.#materialize(started, sources, callCache, options);
    } catch (error) {
      const abort = getAbortReason(error, runSignal);
      if (abort !== undefined) {
        throw new QErrors.Aborted(getErrorMessage(error), {
          cause: abort.reason,
        });
      }
      throw new QErrors.QueryFailed(getErrorMessage(error), { cause: error });
    }
  };

  /**
   * Resolve the database/schema that holds the materialized tables.
   * @throws {unknown} If attaching the storage file fails (retried by the next call), or the abort reason: the file is then attached for the next call.
   */
  readonly #resolveTarget = async (
    signal: AbortSignal
  ): Promise<{
    target: Target;
    /** Time to attach the file, when attached by this call. */
    attachMs?: number;
  }> => {
    const storage = this.#storage;
    if (storage === "memory") {
      return { target: await this.#getCurrentTarget(signal) };
    }
    if ("directory" in storage) {
      // each table has its own database, see `#createItems`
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
    this.#target ??= this.#startAttaching(storage.file);
    const attached = this.#target;
    // a transaction can't be committed when it fails
    const target = await withConnectionLock(
      this.#dsDuck.getConnection(),
      async () => await raceAbort(attached, signal),
      { signal }
    );
    return attaching ? { target, attachMs: Date.now() - start } : { target };
  };

  /** Attach the file, the next call tries again when it fails. */
  readonly #startAttaching = (file: string): Promise<Target> => {
    const attaching = this.#attachFile(file);
    void (async () => {
      try {
        await attaching;
      } catch {
        this.#target = undefined;
      }
    })();
    return attaching;
  };

  /**
   * The current database and schema of a connection of a manager: another
   * connection reuses or drops the tables, and `USE` can differ on it.
   */
  readonly #getCurrentTarget = async (signal: AbortSignal): Promise<Target> => {
    const { closeSignal, endSignal } = getConnectionLifecycle(
      this.#dsDuck.getConnection()
    );
    if (closeSignal === undefined && endSignal === undefined) {
      return {};
    }
    const { data } = await this.#dsDuck.queryOneOrThrow(
      sqlTag<{
        database: string;
        schema: string;
      }>`SELECT current_database() AS database, current_schema() AS schema`,
      { signal, timeout: Infinity }
    );
    return data;
  };

  readonly #attachFile = async (file: string): Promise<Target> => {
    try {
      const attached = await attachSharedFile({
        instance: this.#dsDuck.getConnection().instance,
        file,
        alias: `crossquery_${randomSuffix()}`,
        logger: this.#logger,
      });
      this.#attachedFile = attached;
      return { database: attached.alias };
    } catch (error) {
      if (getErrorMessage(error).includes("Could not set lock")) {
        throw new Error(
          `The storage file '${file}' is used by another process: use \`storage: { directory }\` instead, each process has its own files`,
          { cause: error }
        );
      }
      throw error;
    }
  };

  /**
   * Materialize the sources, the run ends when they are released (or fail).
   * @throws {unknown} If the run is aborted (`signal` or close) or the materialization fails.
   */
  readonly #materialize = async <TSources extends CrossQuerySources>(
    { connection, signal, spans, end }: Run,
    sources: TSources,
    callCache: CrossQueryCallCacheOptions | undefined,
    { releaseOnClose = true, timeout }: MaterializeOptions
  ): Promise<Materialized<TSources>> => {
    const { runInContext, runCallback, closeSignal } = connection;
    try {
      const materialized = await runInContext(
        async () =>
          await this.#materializeRun(
            { connection, signal, spans },
            sources,
            callCache,
            timeout !== undefined
          )
      );
      let releasePromise: Promise<QMetaSpan> | undefined;
      const onConnectionClose = () => {
        if (this.#heldReleases.has(release)) {
          void release();
        }
      };
      const release = async (
        releaseOptions?: ReleaseOptions
      ): Promise<QMetaSpan> => {
        releasePromise ??= runInContext(async () => {
          try {
            return await materialized.release(releaseOptions);
          } finally {
            this.#heldReleases.delete(release);
            // the connection can have many runs, in a long callback
            closeSignal?.removeEventListener("abort", onConnectionClose);
            await end(releaseOptions);
          }
        });
        return await releasePromise;
      };
      try {
        signal.throwIfAborted();
      } catch (error) {
        await release();
        throw error;
      }
      if (releaseOnClose) {
        this.#heldReleases.add(release);
        // The callback might never end, as in `close()`. A stream closes itself
        closeSignal?.addEventListener("abort", onConnectionClose, {
          once: true,
        });
      }
      return { ...materialized, runInContext, runCallback, release };
    } catch (error) {
      await end();
      throw error;
    }
  };

  /**
   * Create and load the tables of the sources, reusing the cached ones.
   * @throws {Error} If there is no source.
   * @throws {Error} If a source alias has other characters than alphanumeric ones and underscores.
   * @throws {Error} If a source fails to load, after releasing the tables.
   * @throws {unknown} If it gives up waiting for its turn to query (abort reason, `DuckdbAcquireTimeoutError`), after releasing the tables.
   */
  readonly #materializeRun = async <TSources extends CrossQuerySources>(
    { connection, signal, spans }: Pick<Run, "connection" | "signal" | "spans">,
    sources: TSources,
    callCache: CrossQueryCallCacheOptions | undefined,
    hasTimeout: boolean
  ): Promise<Omit<Materialized<TSources>, "runInContext" | "runCallback">> => {
    const callTtlMs =
      callCache?.ttl === undefined ? undefined : parseDuration(callCache.ttl);
    const entries = getSourceEntries(sources);
    const inTransaction = isInConnectionTransaction(
      this.#dsDuck.getConnection()
    );
    // lazy cleanup outside transactions, which may roll back
    if (!inTransaction) {
      this.#cache.prune();
    }
    const { target, attachMs } = await this.#resolveTarget(signal);
    const items = this.#createItems(entries, {
      target,
      // a transaction may roll back: nothing is cached in it
      cacheable: !inTransaction,
      callCache,
      callTtlMs,
      hasTimeout,
    });
    const release = this.#createRelease(items, signal);
    if (attachMs !== undefined) {
      spans.push({
        type: "cross-query:attach",
        timeMs: attachMs,
        affectedRows: 0,
      });
    }

    this.#logger.debug("Materializing {count} source(s): {aliases}", {
      count: items.length,
      aliases: items.map((item) => item.alias).join(", "),
    });
    const start = Date.now();
    const { results, failure } = await this.#loadAll(
      items,
      signal,
      connection.keepFor
    );
    if (items.some((item) => item.attachMs !== undefined)) {
      spans.push({
        type: "cross-query:attach",
        timeMs: items.reduce((sum, item) => sum + (item.attachMs ?? 0), 0),
        affectedRows: 0,
      });
    }
    spans.push(...toMaterializationSpans(items, results));
    if (failure !== undefined) {
      spans.push(await release());
      throw new Error(
        `Can't materialize source '${failure.alias}' into table ${failure.table} - ${getErrorMessage(failure.cause)}`,
        { cause: failure.cause }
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
    if (connection.takeTurn !== undefined) {
      try {
        await measureAcquire(spans, connection.takeTurn(signal));
      } catch (error) {
        spans.push(await release());
        throw error;
      }
    }

    const context = {
      dsDuck: connection.dsDuck,
      tables: Object.fromEntries(items.map((i) => [i.alias, i.table])),
      ref: Object.fromEntries(
        // the name is generated (validated identifiers)
        items.map((i) => [i.alias, sqlTag.raw(i.table.getFullName())])
      ),
      signal,
    } as CrossQueryContext<TSources>;
    return {
      context,
      signal,
      spans,
      release,
    };
  };

  /**
   * One item per source, with its table (named after the alias) and, when the
   * source is cached, its cache key and options.
   * @throws {Error} If the cache options of a source are invalid or have no ttl.
   * @throws {unknown} If the cache key of a source can't be created.
   */
  readonly #createItems = (
    entries: readonly [string, CrossQuerySource][],
    params: {
      target: Target;
      cacheable: boolean;
      callCache: CrossQueryCallCacheOptions | undefined;
      callTtlMs: number | undefined;
      hasTimeout: boolean;
    }
  ): Item[] => {
    const { target, cacheable, callCache, callTtlMs, hasTimeout } = params;
    // the names are generated from validated aliases
    return entries.map(([alias, source]) => {
      const { cache } = source;
      const isCached = cache !== undefined && cacheable;
      let itemCache: Item["cache"];
      // in the names of a cached table, to recognize its query
      let cacheKey: string | undefined;
      if (isCached) {
        // the call wins over the source, which wins over the default
        const options = normalizeCacheOptions(
          cache,
          callCache?.ttl ?? cache.ttl ?? this.#defaultTtl
        );
        const { sql, parameters } = source.source.compile();
        cacheKey = createCacheKey({
          namespace: options.namespace,
          sql,
          parameters,
          schema: source.source.getSchema(),
        });
        itemCache = {
          isDedupe: false,
          options,
          ...(callTtlMs === undefined ? {} : { maxAgeMs: callTtlMs }),
          key: cacheKey,
        };
      } else if (this.#dedupe !== undefined && cacheable) {
        itemCache = this.#getDedupeOptions(alias, source);
      }
      return {
        alias,
        source,
        table: createRandomTable({
          prefix: isCached ? `_cache_${alias}_${cacheKey}` : `_mat_${alias}`,
          ...(this.#scratch === undefined
            ? target
            : { database: this.#scratch.createName(cacheKey) }),
          // the current database can have any name
          quoted: true,
        }),
        ...(itemCache === undefined ? {} : { cache: itemCache }),
        hasTimeout,
      };
    });
  };

  /**
   * Key of the load of a source without cache. Undefined when its query can't
   * be compared (ie: a parameter of a custom class): it isn't deduplicated.
   */
  readonly #getDedupeOptions = (
    alias: string,
    { datasource, source }: CrossQuerySource
  ): Item["cache"] => {
    const namespace = `datasource:${getDatasourceId(datasource)}`;
    try {
      const { sql, parameters } = source.compile();
      const schema = source.getSchema();
      return {
        isDedupe: true,
        options: { namespace, ttlMs: 0, tags: [] },
        key: createCacheKey({ namespace, sql, parameters, schema }),
      };
    } catch (error) {
      this.#logger.debug(
        "Source '{alias}' isn't deduplicated: {errorMessage}",
        { alias, errorMessage: getErrorMessage(error) }
      );
      return undefined;
    }
  };

  /** Where the table of an item is shared. */
  readonly #getRegistry = (
    cache: NonNullable<Item["cache"]>
  ): MaterializationCache<LoadResult> =>
    cache.isDedupe && this.#dedupe !== undefined ? this.#dedupe : this.#cache;

  /**
   * The function giving back the cached tables of the items and dropping the
   * others (the table of a failed load is dropped as well).
   */
  readonly #createRelease =
    (items: readonly Item[], signal: AbortSignal) =>
    async (options?: ReleaseOptions): Promise<QMetaSpan> => {
      const isAborted = options?.isAborted;
      const start = Date.now();
      const dropped = await Promise.all(
        items.map(async ({ cache, entry, table }) => {
          if (cache === undefined) {
            return await waitForDrop(this.#dropTable(table), signal, isAborted);
          }
          if (entry === undefined) {
            return false;
          }
          if (cache.isDedupe) {
            return await waitForDrop(
              this.#getRegistry(cache).releaseAndDrop(entry),
              signal,
              isAborted
            );
          }
          // the drop of an expired cached table isn't part of the run
          this.#cache.release(entry);
          return false;
        })
      );
      const droppedCount = dropped.filter(Boolean).length;
      const released = items.filter((item) => item.entry !== undefined).length;
      const timeMs = Date.now() - start;
      this.#logger.debug(
        "Cleaned up in {timeMs}ms: {dropped} table(s) dropped, {released} shared table(s) released",
        { timeMs, dropped: droppedCount, released }
      );
      return {
        type: "cross-query:cleanup",
        timeMs,
        affectedRows: droppedCount,
      };
    };

  /**
   * Wait for the drops that the aborted calls didn't wait for. Not for long
   * either: someone else's transaction might hold the connection.
   */
  readonly #settleDrops = async (): Promise<void> => {
    if (this.#drops.size === 0) {
      return;
    }
    const settled = Promise.allSettled(this.#drops);
    if (!(await waitForDrop(settled, undefined, true))) {
      this.#logger.warn(
        "cross-query: closed with {count} table(s) still to drop, it's done when the connection is free",
        { count: this.#drops.size }
      );
    }
  };

  /**
   * Load the sources, `concurrency` at a time. The first failure aborts the
   * loads in progress and the ones not started, it's the one reported.
   */
  readonly #loadAll = async (
    items: Item[],
    signal: AbortSignal | undefined,
    keepFor: RunConnection["keepFor"]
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
          results[index] = await this.#loadSource(item, loadSignal, keepFor);
        } catch (error) {
          if (failure === undefined) {
            failure = {
              alias: item.alias,
              table: item.table.getFullName(),
              cause: error,
            };
            // tells a cancelled source from a failing one in its logs
            controller.abort(
              new Error(`Source '${item.alias}' failed`, { cause: error })
            );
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

  /**
   * Load a source into its table, from the cache when it is cached.
   * @throws {unknown} If the load fails or is aborted (the table of a failed load is dropped).
   */
  readonly #loadSource = async (
    item: Item,
    signal: AbortSignal,
    keepFor: RunConnection["keepFor"]
  ): Promise<LoadResult> => {
    const { cache } = item;
    if (cache === undefined) {
      item.origin = "loaded";
      return await this.#loadInto(item, signal);
    }
    const start = Date.now();
    let loadedHere = false;
    if (!cache.isDedupe) {
      this.#startPruneTimer();
    }
    const { entry, hit } = await this.#getRegistry(cache).acquire({
      key: cache.key,
      loadKey: `${cache.key}:${getLoadPolicy(item)}`,
      options: cache.options,
      maxAgeMs: cache.maxAgeMs,
      signal,
      // The cache aborts this load when its last waiting run gives up.
      load: async (loadSignal) => {
        loadedHere = true;
        const { table } = item;
        const load = async () => {
          try {
            const result = await this.#loadInto(item, loadSignal);
            return {
              table,
              result,
              sourceDatabase: item.source.sourceDatabase,
            };
          } catch (error) {
            await waitForDrop(this.#dropTable(table), loadSignal);
            throw error;
          }
        };
        // other runs can wait for it: it keeps the connection of this one,
        // even when this run is aborted
        return await keepFor(load());
      },
    });
    item.entry = entry;
    item.table = entry.table;
    item.origin = getCacheOrigin({
      isDedupe: cache.isDedupe,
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
    if (loadedHere) {
      return entry.result;
    }
    // nothing loaded by this run: the time is the one spent waiting, if any
    return {
      ...entry.result,
      timeMs: hit ? 0 : Date.now() - start,
      createTableDDL: "",
    };
  };

  /**
   * @throws {unknown} If the scratch database can't be attached, or if the load fails or is aborted.
   */
  readonly #loadInto = async (
    item: Item,
    signal: AbortSignal
  ): Promise<LoadResult> => {
    const connection = this.#dsDuck.getConnection();
    const { databaseName } = item.table;
    if (this.#scratch === undefined || databaseName === undefined) {
      return await this.#loadOn(connection, item, signal);
    }
    const scratch = this.#scratch;
    // On its own connection: a transaction (also a `BEGIN` query, unknown here)
    // only writes to one database. The attach and the load still hold the
    // connection of the run: a transaction ends after them, can't be committed
    // when they fail, and stays active while the rows come.
    return await withConnectionLock(
      connection,
      async (lockSignal) => {
        const loadSignal = combineSignals(signal, lockSignal) ?? signal;
        const start = Date.now();
        // given up when aborted: it's removed once attached, see `#dropTable`
        await raceAbort(
          scratch.attach(
            databaseName,
            connection.instance,
            item.cache?.isDedupe === false ? item.cache.key : undefined
          ),
          loadSignal
        );
        item.attachMs = Date.now() - start;
        return await withNewConnection(connection.instance, async (conn) => {
          // only the `idleTimeoutMs` of the transaction applies
          const loading = new DuckdbDatasource({
            connection: conn,
            idleTimeoutMs: Infinity,
          });
          return await this.#loadOn(
            loading.getConnection(),
            item,
            loadSignal,
            getConnectionLifecycle(connection).markActive
          );
        });
      },
      { signal }
    );
  };

  readonly #loadOn = async (
    conn: DuckDBConnection,
    {
      alias,
      source: { datasource, source, streamOptions },
      table,
      cache,
      hasTimeout,
    }: Item,
    signal: AbortSignal,
    /** Called for each row, when `conn` isn't the connection of the run. */
    onRow?: () => void
  ): Promise<LoadResult> => {
    const strategy = this.#strategy;
    const rows = datasource.stream(source.getQuery(), {
      ...streamOptions,
      // instead of the default one of the datasource, not of the one of the
      // source: the first of the two to abort wins
      ...(hasTimeout && streamOptions?.timeout === undefined
        ? { timeout: Infinity }
        : {}),
      // the name of the query in the datasource logs
      name: alias,
      chunkSize: strategy.chunkSize,
      signal,
    });
    const result = await new DuckTableLoader({
      conn,
      strategy,
      logger: this.#logger,
    }).load({
      table,
      schema: source.getSchema(),
      rows: onRow === undefined ? rows : tapRows(rows, onRow),
      mode: "create",
      checkpoint: {
        // an attached database is written, a table of a cached source in
        // memory is compressed when asked (see `cache.memory.compress`)
        onComplete:
          this.#storage !== "memory" ||
          (this.#compressCache && cache?.isDedupe === false),
      },
      signal,
    });
    const materializedRows = await countMaterializedTableRows(
      this.#dsDuck,
      table,
      signal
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

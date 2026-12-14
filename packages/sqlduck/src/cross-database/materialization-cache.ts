import { createHash } from "node:crypto";

import * as z from "zod";

import type { Table } from "../objects/table.ts";

/**
 * Duration in milliseconds, or a string like `"500ms"`, `"30s"`, `"10m"`,
 * `"2h"` or `"1d"`.
 */
export type CrossDatabaseDuration =
  | number
  | `${number}${"ms" | "s" | "m" | "h" | "d"}`;

/**
 * Cache policy of a source, see `kyselySource()`.
 */
export type CrossDatabaseCacheOptions = {
  /**
   * Identifies the database the source reads from. It's part of the cache key
   * and must differ for sources that run the same query on different
   * databases (ie: one per tenant), otherwise one would be served the data of
   * the other.
   */
  namespace: string;
  /**
   * How long the materialized table can be reused. Defaults to the `cache.ttl`
   * of the `CrossDatabase`, and can be overridden per call (`cache.ttl` of
   * `query()`, `stream()` and the exports).
   */
  ttl?: CrossDatabaseDuration;
  /**
   * Labels to invalidate the entries with `cross.cache.invalidate({ tags })`.
   */
  tags?: readonly string[];
};

/**
 * Defaults of the cached sources, see the `cache` param of `CrossDatabase`.
 */
export type CrossDatabaseCacheDefaults = {
  /**
   * Used by the sources that have no `ttl` in their `cache` option.
   */
  ttl?: CrossDatabaseDuration;
};

/**
 * Cache options of one call (`query()`, `stream()` and the exports).
 */
export type CrossDatabaseCallCacheOptions = {
  /**
   * Overrides the `ttl` of the cached sources for this call:
   * - a table is reused only if it was loaded less than `ttl` ago, otherwise
   *   it is loaded again (and replaces the cached one),
   * - a table loaded by this call expires after `ttl`.
   *
   * Sources without `cache` are not affected.
   */
  ttl?: CrossDatabaseDuration;
};

export type CrossDatabaseInvalidateParams = {
  /** Invalidate the entries having any of these tags. */
  tags?: readonly string[];
  /** Invalidate the entries of this namespace. */
  namespace?: string;
};

/**
 * A table kept by the cache, see `cross.cache.entries()`.
 */
export type CrossDatabaseCacheEntryInfo = {
  /** Full name of the cached table, ie: `_cache_users_k3j9x0a` */
  tableName: string;
  /** Database the table was loaded from, ie: `kysely/pg`, when known. */
  sourceDatabase?: string;
  namespace: string;
  tags: readonly string[];
  /** When the table was loaded. */
  loadedAt: Date;
  /** Time it took to load the table from its source, in milliseconds. */
  loadTimeMs: number;
  /** Number of rows loaded. */
  rows: number;
  /** When the table stops being reused: its `ttl` is over. */
  expiresAt: Date;
  /** Number of calls using the table right now. */
  inUse: number;
};

export type NormalizedCacheOptions = {
  namespace: string;
  ttlMs: number;
  tags: readonly string[];
};

const UNITS_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export const parseDuration = (value: CrossDatabaseDuration): number => {
  let ms: number;
  if (typeof value === "number") {
    ms = value;
  } else {
    const match = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)$/.exec(value);
    if (match === null) {
      throw new Error(
        `Invalid cache ttl '${value}', expected a number of milliseconds or a duration like '30s', '10m'`
      );
    }
    ms = Number(match[1]) * UNITS_MS[match[2] as keyof typeof UNITS_MS];
  }
  if (!Number.isFinite(ms) || ms <= 0) {
    throw new Error(`Invalid cache ttl '${String(value)}', must be positive`);
  }
  return ms;
};

/**
 * Fail early on invalid options (the ttl can still come from elsewhere).
 */
export const assertCacheOptions = (
  options: CrossDatabaseCacheOptions
): void => {
  if (options.namespace.trim() === "") {
    throw new Error("The cache namespace can't be empty");
  }
  if (options.ttl !== undefined) {
    parseDuration(options.ttl);
  }
};

/**
 * @param ttl The ttl in force: of the call, else of the source, else the default.
 */
export const normalizeCacheOptions = (
  options: CrossDatabaseCacheOptions,
  ttl: CrossDatabaseDuration | undefined
): NormalizedCacheOptions => {
  assertCacheOptions(options);
  if (ttl === undefined) {
    throw new Error(
      `No cache ttl for the namespace '${options.namespace}': set it in the cache option of the source, in the cache option of the CrossDatabase or of the call`
    );
  }
  return {
    namespace: options.namespace,
    ttlMs: parseDuration(ttl),
    tags: [...(options.tags ?? [])],
  };
};

/**
 * Key of a cached source: the namespace, the compiled query with its
 * parameters, and the schema of the table.
 */
export const createCacheKey = (params: {
  namespace: string;
  sql: string;
  parameters: readonly unknown[];
  schema: z.ZodType;
}): string => {
  const { namespace, sql, parameters, schema } = params;
  return createHash("sha256")
    .update(
      JSON.stringify(
        [
          namespace,
          sql,
          parameters,
          z.toJSONSchema(schema, { unrepresentable: "any" }),
        ],
        (_key, value: unknown) =>
          typeof value === "bigint" ? `${value}n` : value
      )
    )
    .digest("hex")
    .slice(0, 32);
};

export type CacheEntry<TResult> = {
  readonly key: string;
  readonly namespace: string;
  readonly tags: readonly string[];
  readonly table: Table;
  readonly result: TResult;
  readonly sourceDatabase: string | undefined;
  readonly loadedAt: number;
  readonly expiresAt: number;
  /** Number of runs using the table. */
  refs: number;
  /** No longer served, the table is dropped once unused. */
  retired: boolean;
};

type Pending<TResult> = {
  /** Runs waiting for the load, each one gets a ref on the entry. */
  waiters: number;
  readonly options: NormalizedCacheOptions;
  /**
   * Invalidated while loading: the runs waiting for it use the table, but it
   * isn't kept, what it read may be older than the invalidation.
   */
  invalidated: boolean;
  promise: Promise<CacheEntry<TResult>>;
};

export type Acquired<TResult> = {
  entry: CacheEntry<TResult>;
  /** Whether the table was already materialized. */
  hit: boolean;
};

const waitFor = async <T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined
): Promise<T> => {
  if (signal === undefined) {
    return await promise;
  }
  signal.throwIfAborted();
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  const onAbort = () => {
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the abort reason
    reject(signal.reason);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
};

/**
 * In-process registry of the materialized tables that can be reused.
 *
 * - concurrent runs needing the same key share a single load,
 * - a table in use (`refs > 0`) is never dropped: when replaced, invalidated
 *   or expired it is retired, and dropped when its last run is done,
 * - the load is not tied to the signal of the run that triggered it, since
 *   other runs may wait for it.
 */
export class MaterializationCache<TResult> {
  readonly #entries = new Map<string, CacheEntry<TResult>>();
  readonly #pending = new Map<string, Pending<TResult>>();
  readonly #drop: (table: Table) => Promise<void>;

  constructor(drop: (table: Table) => Promise<void>) {
    this.#drop = drop;
  }

  /** Number of tables that can be served. */
  get size(): number {
    return this.#entries.size;
  }

  /** The entries that can be served, in the order they were first loaded. */
  entries = (): readonly CacheEntry<TResult>[] => [...this.#entries.values()];

  acquire = async (params: {
    key: string;
    options: NormalizedCacheOptions;
    /**
     * A table loaded longer ago is not reused, even if it isn't expired.
     */
    maxAgeMs?: number | undefined;
    load: () => Promise<{
      table: Table;
      result: TResult;
      sourceDatabase?: string | undefined;
    }>;
    signal?: AbortSignal | undefined;
  }): Promise<Acquired<TResult>> => {
    const { key, options, maxAgeMs, load, signal } = params;
    const current = this.#entries.get(key);
    const now = Date.now();
    if (
      current !== undefined &&
      current.expiresAt > now &&
      (maxAgeMs === undefined || now - current.loadedAt <= maxAgeMs)
    ) {
      current.refs++;
      return { entry: current, hit: true };
    }
    let pending = this.#pending.get(key);
    if (pending === undefined) {
      const created: Pending<TResult> = {
        waiters: 0,
        options,
        invalidated: false,
        promise: Promise.resolve() as unknown as Promise<CacheEntry<TResult>>,
      };
      created.promise = this.#load(key, options, load, created);
      this.#pending.set(key, created);
      pending = created;
    }
    pending.waiters++;
    try {
      return { entry: await waitFor(pending.promise, signal), hit: false };
    } catch (error) {
      // gave up (abort): give back the ref counted for this run, once loaded
      pending.promise
        .then((entry) => {
          this.release(entry);
          return entry;
        })
        .catch(() => {
          // the load failed, no ref was taken
        });
      throw error;
    }
  };

  readonly #load = async (
    key: string,
    options: NormalizedCacheOptions,
    load: () => Promise<{
      table: Table;
      result: TResult;
      sourceDatabase?: string | undefined;
    }>,
    pending: Pending<TResult>
  ): Promise<CacheEntry<TResult>> => {
    try {
      const { table, result, sourceDatabase } = await load();
      const entry: CacheEntry<TResult> = {
        key,
        namespace: options.namespace,
        tags: options.tags,
        table,
        result,
        sourceDatabase,
        loadedAt: Date.now(),
        expiresAt: Date.now() + options.ttlMs,
        refs: pending.waiters,
        // an invalidated load is dropped once the waiting runs are done
        retired: pending.invalidated,
      };
      if (!pending.invalidated) {
        const previous = this.#entries.get(key);
        this.#entries.set(key, entry);
        if (previous !== undefined) {
          this.#retire(previous);
        }
      }
      return entry;
    } finally {
      // synchronous with the entry registration: no run can join in between
      this.#pending.delete(key);
    }
  };

  /**
   * Give back a table acquired with `acquire()`.
   */
  release = (entry: CacheEntry<TResult>): void => {
    entry.refs--;
    if (entry.retired && entry.refs === 0) {
      void this.#drop(entry.table);
    }
  };

  /**
   * Stop serving the matching entries: the next run loads them again. The
   * matching loads in progress are not kept either (what they read may be
   * older than the invalidation).
   * @returns The number of invalidated entries and loads in progress.
   */
  invalidate = (params: CrossDatabaseInvalidateParams): number => {
    const { tags, namespace } = params;
    if (tags === undefined && namespace === undefined) {
      throw new Error("invalidate() needs tags or a namespace");
    }
    const matches = (options: {
      namespace: string;
      tags: readonly string[];
    }): boolean =>
      (namespace === undefined || options.namespace === namespace) &&
      (tags === undefined || options.tags.some((tag) => tags.includes(tag)));
    let count = this.#retireWhere(matches);
    for (const pending of this.#pending.values()) {
      if (!pending.invalidated && matches(pending.options)) {
        pending.invalidated = true;
        count++;
      }
    }
    return count;
  };

  /**
   * Drop the expired tables (the ones in use are dropped once released).
   * @returns The number of pruned entries.
   */
  prune = (): number => {
    const now = Date.now();
    return this.#retireWhere((entry) => entry.expiresAt <= now);
  };

  /**
   * Stop serving every entry and wait for the drops of the unused tables.
   * The loads in progress are not kept.
   */
  clear = async (): Promise<void> => {
    for (const pending of this.#pending.values()) {
      pending.invalidated = true;
    }
    const drops: Promise<void>[] = [];
    for (const entry of this.#entries.values()) {
      entry.retired = true;
      if (entry.refs === 0) {
        drops.push(this.#drop(entry.table));
      }
    }
    this.#entries.clear();
    await Promise.all(drops);
  };

  readonly #retireWhere = (
    predicate: (entry: CacheEntry<TResult>) => boolean
  ): number => {
    let count = 0;
    for (const entry of this.#entries.values()) {
      if (predicate(entry)) {
        this.#entries.delete(entry.key);
        this.#retire(entry);
        count++;
      }
    }
    return count;
  };

  readonly #retire = (entry: CacheEntry<TResult>): void => {
    entry.retired = true;
    if (entry.refs === 0) {
      void this.#drop(entry.table);
    }
  };
}

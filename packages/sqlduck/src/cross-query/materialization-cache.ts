import { createHash } from "node:crypto";

import * as z from "zod";

import type { Table } from "../objects/table.ts";
import { toError } from "../utils/to-error.ts";
import { encodeKeyValue } from "./encode-key-value.ts";

/**
 * Duration in milliseconds, or a string like `"500ms"`, `"30s"`, `"10m"`,
 * `"2h"` or `"1d"`.
 */
export type CrossQueryDuration =
  | number
  | `${number}${"ms" | "s" | "m" | "h" | "d"}`;

/**
 * Cache policy of a source, see `kyselySource()`.
 */
export type CrossQueryCacheOptions = {
  /**
   * Identifies the database the source reads from. It's part of the cache key
   * and must differ for sources that run the same query on different
   * databases (ie: one per tenant), otherwise one would be served the data of
   * the other.
   */
  namespace: string;
  /**
   * How long the materialized table can be reused. Defaults to the `cache.ttl`
   * of the `CrossQuery`, and can be overridden per call (`cache.ttl` of
   * `query()`, `stream()` and the exports).
   */
  ttl?: CrossQueryDuration;
  /**
   * Labels to invalidate the entries with `cross.cache.invalidate({ tags })`.
   */
  tags?: readonly string[];
};

/**
 * Defaults of the cached sources, see the `cache` param of `CrossQuery`.
 */
export type CrossQueryCacheDefaults = {
  /**
   * Used by the sources that have no `ttl` in their `cache` option.
   */
  ttl?: CrossQueryDuration;
  /**
   * Remove the expired tables every `pruneInterval`, ie: `"1m"`, instead of
   * waiting for the next call or `cache.prune()`. Not set by default.
   *
   * The timer starts with the first cached table, doesn't keep the process
   * alive and stops on `close()` (it starts again with the next cached table).
   */
  pruneInterval?: CrossQueryDuration;
  /**
   * Options of the cached tables kept in memory (the `"memory"` storage).
   * `memory.compress` is not set by default.
   *
   * A table loaded in memory is uncompressed, `memory.compress` checkpoints the
   * database after each load of a cached source (the tables of the sources
   * without `cache` are dropped after the query: they aren't compressed).
   * It has no effect with a file or attached database storage, which is
   * already checkpointed.
   *
   * Cost and gain, measured with DuckDB 2.0.1 on rows made of an integer, a
   * random float, a short string and a random UUID:
   *
   * | Rows | Load | Checkpoint | Memory before / after |
   * | --- | --- | --- | --- |
   * | 100k | 75 ms | 30 ms | 8 / 4 MB |
   * | 1M | 528 ms | 42 ms | 82 / 39 MB |
   * | 5M | 2615 ms | 144 ms | 410 / 194 MB |
   *
   * So about 30 ms plus 25 ms per million rows added to each load (5 to 8%
   * of the load for large tables) for a table about 2x smaller. The gain
   * depends on the data: repetitive values shrank 10x, random values
   * compress little. DuckDB may make other writers on the database wait
   * during a checkpoint.
   *
   * @example
   * ```typescript
   * new CrossQuery({
   *   duckdb,
   *   cache: { ttl: "10m", memory: { compress: true } },
   * });
   * ```
   */
  memory?: {
    /**
     * Compress the cached tables kept in memory, once loaded. Not set by
     * default, see `memory`.
     */
    compress?: boolean;
  };
};

/**
 * Cache options of one call (`query()`, `stream()` and the exports).
 */
export type CrossQueryCallCacheOptions = {
  /**
   * Overrides the `ttl` of the cached sources for this call:
   * - a table is reused only if it was loaded less than `ttl` ago, otherwise
   *   it is loaded again (and replaces the cached one),
   * - a table loaded by this call expires after `ttl`.
   *
   * Sources without `cache` are not affected.
   */
  ttl?: CrossQueryDuration;
};

export type CrossQueryInvalidateParams = {
  /** Invalidate the entries having any of these tags. */
  tags?: readonly string[];
  /** Invalidate the entries of this namespace. */
  namespace?: string;
};

/**
 * A table kept by the cache, see `cross.cache.entries()`.
 */
export type CrossQueryCacheEntryInfo = {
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

/**
 * Parse a positive numeric or unit-suffixed cache duration into milliseconds.
 *
 * @throws {Error} If the duration is malformed, non-finite or not positive.
 */
export const parseDuration = (
  value: CrossQueryDuration,
  label = "cache ttl"
): number => {
  let ms: number;
  if (typeof value === "number") {
    ms = value;
  } else {
    const match = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)$/.exec(value);
    if (match === null) {
      throw new Error(
        `Invalid ${label} '${value}', expected a number of milliseconds or a duration like '30s', '10m'`
      );
    }
    ms = Number(match[1]) * UNITS_MS[match[2] as keyof typeof UNITS_MS];
  }
  if (!Number.isFinite(ms) || ms <= 0) {
    throw new Error(`Invalid ${label} '${String(value)}', must be positive`);
  }
  return ms;
};

/**
 * Fail early on invalid options (the ttl can still come from elsewhere).
 *
 * @throws {Error} If the namespace is empty or the supplied TTL is invalid.
 */
export const assertCacheOptions = (options: CrossQueryCacheOptions): void => {
  if (options.namespace.trim() === "") {
    throw new Error("The cache namespace can't be empty");
  }
  if (options.ttl !== undefined) {
    parseDuration(options.ttl);
  }
};

/**
 * @param ttl - The ttl in force: of the call, else of the source, else the default.
 * @throws {Error} If the options are invalid or no TTL is available.
 */
export const normalizeCacheOptions = (
  options: CrossQueryCacheOptions,
  ttl: CrossQueryDuration | undefined
): NormalizedCacheOptions => {
  assertCacheOptions(options);
  if (ttl === undefined) {
    throw new Error(
      `No cache ttl for the namespace '${options.namespace}': set it in the cache option of the source, in the cache option of the CrossQuery or of the call`
    );
  }
  return {
    namespace: options.namespace,
    ttlMs: parseDuration(ttl),
    tags: [...(options.tags ?? [])],
  };
};

const schemaDigests = new WeakMap<z.ZodType, string>();

/**
 * Digest of the structure of a schema, computed once per schema instance
 * (converting to JSON Schema is the costly part of a cache key, and zod
 * schemas are immutable).
 *
 * @throws {unknown} If the schema cannot be converted to JSON Schema.
 */
const getSchemaDigest = (schema: z.ZodType): string => {
  let digest = schemaDigests.get(schema);
  if (digest === undefined) {
    digest = createHash("sha256")
      .update(
        // the result is plain JSON
        JSON.stringify(
          z.toJSONSchema(schema, {
            unrepresentable: "any",
            // JSON Schema has no Date nor bigint: without their type, such a
            // schema (it can't create a table) could have the key of a valid
            // one, whose run would get its error when they share a load
            override: ({ zodSchema, jsonSchema }) => {
              jsonSchema.zodType = zodSchema._zod.def.type;
            },
          })
        )
      )
      .digest("hex");
    schemaDigests.set(schema, digest);
  }
  return digest;
};

/**
 * Key of a cached source: the namespace, the compiled query with its
 * parameters, and the schema of the table.
 *
 * It decides whose rows a call gets, and parameters come from users: a
 * cryptographic hash is needed, the collisions of the others (ie: xxHash) are
 * easy to find on purpose. The first 128 bits of the SHA-256, in base 36: 25
 * digits or lowercase letters, short and safe in the name of a table or a file.
 *
 * @throws {unknown} If query parameters cannot be serialized or the schema
 *   cannot be converted to JSON Schema.
 */
export const createCacheKey = (params: {
  namespace: string;
  sql: string;
  parameters: readonly unknown[];
  schema: z.ZodType;
}): string => {
  const { namespace, sql, parameters, schema } = params;
  assertCacheKeyParameters(parameters);
  const hash = createHash("sha256")
    .update(
      encodeKeyValue([namespace, sql, parameters, getSchemaDigest(schema)])
    )
    .digest("hex")
    .slice(0, 32);
  return BigInt(`0x${hash}`).toString(36).padStart(25, "0");
};

/**
 * Assert the own values of an array or a plain object, which must not be
 * cyclic and must be data properties (no getter).
 */
const assertCacheKeyChildren = (
  value: object,
  keys: readonly string[],
  ancestors: Set<object>,
  allowHoles: boolean
): void => {
  if (ancestors.has(value)) {
    throw new TypeError("Unsupported cyclic query parameter in cache key");
  }
  ancestors.add(value);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined
        ? !allowHoles
        : !Object.hasOwn(descriptor, "value")
    ) {
      throw new TypeError("Unsupported accessor query parameter in cache key");
    }
    assertCacheKeyParameters(descriptor?.value, ancestors);
  }
  ancestors.delete(value);
};

/**
 * Assert that the query parameters can be part of a cache key.
 * @throws {TypeError} If a parameter has a `toPostgres` or `toJSON` method.
 * @throws {TypeError} If a parameter is a custom Date, array or object (non standard prototype or own keys).
 * @throws {TypeError} If a parameter has an accessor property or is cyclic.
 * @throws {TypeError} If a parameter has an unsupported type (ie: function, symbol).
 */
const assertCacheKeyParameters = (
  value: unknown,
  ancestors = new Set<object>()
): void => {
  if (
    value === null ||
    value === undefined ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "bigint" ||
    typeof value === "boolean"
  ) {
    return;
  }
  if (
    typeof value === "object" &&
    typeof (value as { toPostgres?: unknown }).toPostgres === "function"
  ) {
    throw new TypeError(
      "Unsupported query parameter with toPostgres in cache key"
    );
  }
  if (value instanceof Date) {
    if (
      Object.getPrototypeOf(value) !== Date.prototype ||
      Reflect.ownKeys(value).length > 0
    ) {
      throw new TypeError(
        "Unsupported custom Date query parameter in cache key"
      );
    }
    return;
  }
  if (Buffer.isBuffer(value)) {
    return;
  }
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) {
      throw new TypeError(
        "Unsupported custom array query parameter in cache key"
      );
    }
    // holes are allowed, they are encoded as undefined
    assertCacheKeyChildren(
      value,
      Array.from({ length: value.length }, (_, index) => String(index)),
      ancestors,
      true
    );
    return;
  }
  if (typeof value === "object") {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError(
        "Unsupported custom object query parameter in cache key"
      );
    }
    if (typeof (value as { toJSON?: unknown }).toJSON === "function") {
      throw new TypeError(
        "Unsupported query parameter with toJSON in cache key"
      );
    }
    assertCacheKeyChildren(value, Object.keys(value), ancestors, false);
    return;
  }
  throw new TypeError(
    `Unsupported query parameter in cache key: ${typeof value}`
  );
};

export type CacheEntry<out TResult> = {
  readonly key: string;
  readonly namespace: string;
  tags: readonly string[];
  readonly table: Table;
  readonly result: TResult;
  readonly sourceDatabase: string | undefined;
  readonly loadedAt: number;
  expiresAt: number;
  /** Number of runs using the table. */
  refs: number;
  /** No longer served, the table is dropped once unused. */
  retired: boolean;
};

type Pending<out TResult> = {
  readonly loadKey: string;
  /** Runs waiting for the load, each one gets a ref on the entry. */
  waiters: number;
  options: NormalizedCacheOptions;
  readonly controller: AbortController;
  /**
   * Invalidated while loading: the runs waiting for it use the table, but it
   * isn't kept, what it read may be older than the invalidation.
   */
  invalidated: boolean;
  promise: Promise<CacheEntry<TResult>>;
  entry?: CacheEntry<TResult>;
};

export type Acquired<out TResult> = {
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
 * - the shared load is aborted once its last waiting run gives up.
 *
 * With `keep: false` only the loads in progress are shared: a table is dropped
 * once the runs that waited for it are done, and never served to another one.
 */
export class MaterializationCache<in out TResult> {
  readonly #entries = new Map<string, CacheEntry<TResult>>();
  readonly #pending = new Map<string, Pending<TResult>>();
  readonly #loads = new Set<Pending<TResult>>();
  readonly #drops = new Set<Promise<void>>();
  readonly #dropFailures: Error[] = [];
  readonly #drop: (table: Table) => Promise<void>;
  readonly #keep: boolean;

  constructor(
    drop: (table: Table) => Promise<void>,
    options?: { keep?: boolean }
  ) {
    this.#drop = drop;
    this.#keep = options?.keep ?? true;
  }

  /** Number of tables that can be served. */
  get size(): number {
    return this.#entries.size;
  }

  /** The entries that can be served, in the order they were first loaded. */
  entries = (): readonly CacheEntry<TResult>[] => [...this.#entries.values()];

  /**
   * Acquire a reusable table, loading it if necessary.
   *
   * @throws {unknown} If `signal` is aborted or the shared load fails; the
   *   abort reason or load error is propagated.
   */
  acquire = async (params: {
    key: string;
    /**
     * Identifies the loads in progress that can be shared, the `key` when not
     * set.
     */
    loadKey?: string;
    options: NormalizedCacheOptions;
    /**
     * A table loaded longer ago is not reused, even if it isn't expired.
     */
    maxAgeMs?: number | undefined;
    load: (signal: AbortSignal) => Promise<{
      table: Table;
      result: TResult;
      sourceDatabase?: string | undefined;
    }>;
    signal?: AbortSignal | undefined;
  }): Promise<Acquired<TResult>> => {
    const { key, loadKey = key, options, maxAgeMs, load, signal } = params;
    signal?.throwIfAborted();
    const current = this.#entries.get(key);
    const now = Date.now();
    const effectiveMaxAge = Math.min(maxAgeMs ?? Infinity, options.ttlMs);
    if (
      current !== undefined &&
      current.expiresAt > now &&
      now - current.loadedAt <= effectiveMaxAge
    ) {
      current.tags = [...new Set([...current.tags, ...options.tags])];
      current.refs++;
      return { entry: current, hit: true };
    }
    let pending = this.#pending.get(loadKey);
    if (pending === undefined) {
      const created: Pending<TResult> = {
        loadKey,
        waiters: 0,
        options: {
          ...options,
          tags: [...new Set([...(current?.tags ?? []), ...options.tags])],
        },
        controller: new AbortController(),
        invalidated: false,
        promise: Promise.resolve() as unknown as Promise<CacheEntry<TResult>>,
      };
      created.promise = this.#load(key, load, created);
      this.#pending.set(loadKey, created);
      this.#loads.add(created);
      pending = created;
    } else {
      pending.options = {
        ...pending.options,
        ttlMs: Math.min(pending.options.ttlMs, options.ttlMs),
        tags: [...new Set([...pending.options.tags, ...options.tags])],
      };
    }
    pending.waiters++;
    try {
      return { entry: await waitFor(pending.promise, signal), hit: false };
    } catch (error) {
      if (pending.entry === undefined) {
        pending.waiters--;
        if (pending.waiters === 0 && !pending.controller.signal.aborted) {
          this.#invalidatePending(pending);
          pending.controller.abort(toError(error));
        }
      } else {
        this.release(pending.entry);
      }
      throw error;
    }
  };

  readonly #load = async (
    key: string,
    load: (signal: AbortSignal) => Promise<{
      table: Table;
      result: TResult;
      sourceDatabase?: string | undefined;
    }>,
    pending: Pending<TResult>
  ): Promise<CacheEntry<TResult>> => {
    try {
      const { table, result, sourceDatabase } = await load(
        pending.controller.signal
      );
      const retired =
        !this.#keep || pending.invalidated || pending.controller.signal.aborted;
      const previous = this.#entries.get(key);
      const entry: CacheEntry<TResult> = {
        key,
        namespace: pending.options.namespace,
        tags: [
          ...new Set([...(previous?.tags ?? []), ...pending.options.tags]),
        ],
        table,
        result,
        sourceDatabase,
        loadedAt: Date.now(),
        expiresAt: Date.now() + pending.options.ttlMs,
        refs: pending.waiters,
        // a retired table is dropped once the waiting runs are done
        retired,
      };
      pending.entry = entry;
      if (!retired) {
        this.#entries.set(key, entry);
        if (previous !== undefined) {
          this.#retire(previous);
        }
      } else if (entry.refs === 0) {
        await this.#dropTracked(entry.table);
      }
      return entry;
    } finally {
      // synchronous with the entry registration: no run can join in between
      if (this.#pending.get(pending.loadKey) === pending) {
        this.#pending.delete(pending.loadKey);
      }
      this.#loads.delete(pending);
    }
  };

  /**
   * Give back a table acquired with `acquire()`.
   */
  release = (entry: CacheEntry<TResult>): void => {
    void this.releaseAndDrop(entry);
  };

  /**
   * Like `release()`, waiting for the drop of the table when it was its last
   * use. A failed drop isn't thrown, it's reported by `clear()`.
   *
   * @returns Whether the table was dropped.
   */
  releaseAndDrop = async (entry: CacheEntry<TResult>): Promise<boolean> => {
    entry.refs--;
    if (!entry.retired || entry.refs > 0) {
      return false;
    }
    await this.#dropTracked(entry.table).catch(() => undefined);
    return true;
  };

  /**
   * Stop serving the matching entries: the next run loads them again. The
   * matching loads in progress are not kept either (what they read may be
   * older than the invalidation).
   * @returns The number of invalidated entries and loads in progress.
   * @throws {Error} If neither `tags` nor `namespace` is provided.
   */
  invalidate = (params: CrossQueryInvalidateParams): number => {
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
    for (const pending of this.#loads) {
      if (!pending.invalidated && matches(pending.options)) {
        this.#invalidatePending(pending);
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
   *
   * @throws {Error} If dropping a cached table fails.
   */
  clear = async (): Promise<void> => {
    const pendingLoads = [...this.#loads];
    for (const pending of pendingLoads) {
      this.#invalidatePending(pending);
    }
    const drops: Promise<void>[] = [];
    for (const entry of this.#entries.values()) {
      entry.retired = true;
      if (entry.refs === 0) {
        drops.push(this.#dropTracked(entry.table));
      }
    }
    this.#entries.clear();
    await Promise.allSettled(drops);
    await Promise.allSettled(pendingLoads.map((pending) => pending.promise));
    await Promise.allSettled(this.#drops);
    const failure = this.#dropFailures.shift();
    if (failure !== undefined) {
      this.#dropFailures.length = 0;
      throw failure;
    }
  };

  /**
   * Stop sharing a load in progress: the runs already waiting for it use its
   * table, which isn't kept.
   */
  readonly #invalidatePending = (pending: Pending<TResult>): void => {
    pending.invalidated = true;
    if (this.#pending.get(pending.loadKey) === pending) {
      this.#pending.delete(pending.loadKey);
    }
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
      void this.#dropTracked(entry.table).catch(() => undefined);
    }
  };

  readonly #dropTracked = (table: Table): Promise<void> => {
    let operation: Promise<void>;
    try {
      operation = this.#drop(table);
    } catch (error) {
      operation = Promise.reject(toError(error));
    }
    const tracking: { promise?: Promise<void> } = {};
    const tracked = (async () => {
      try {
        await operation;
      } catch (error) {
        const dropError = toError(error);
        this.#dropFailures.push(dropError);
        throw dropError;
      } finally {
        if (tracking.promise !== undefined) {
          this.#drops.delete(tracking.promise);
        }
      }
    })();
    tracking.promise = tracked;
    this.#drops.add(tracked);
    return tracked;
  };
}

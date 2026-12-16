import { sqlduckDefaultLogtapeLogger } from "../logger/sqlduck-default-logtape-logger.ts";
import { CrossQuery } from "./cross-query.ts";
import type { CrossQueryParams } from "./types.ts";

/**
 * `Symbol.for` returns the same symbol in every copy of this module: a bundler
 * may duplicate the package (one copy per route, per hot reload...), the
 * instances are still shared.
 */
const REGISTRY = Symbol.for("@flowblade/sqlduck/cross-query/registry");

type RegistryEntry = {
  cross: CrossQuery;
  /** The `duckdb` param the instance was created with. */
  duckdb: CrossQueryParams["duckdb"];
  /** The `duckdb` params already warned about. */
  warned: WeakSet<object>;
};

type Registry = Map<string, RegistryEntry>;

const getRegistry = (): Registry => {
  const holder = globalThis as unknown as { [REGISTRY]?: Registry };
  holder[REGISTRY] ??= new Map();
  return holder[REGISTRY];
};

export type GetOrCreateCrossQueryOptions = {
  /**
   * Called once, with the `key` and the `params`, when the instance is created
   * (not when it is given back). Useful to log or to detect that a hot reload
   * created a new instance.
   */
  onCreate?: (key: string, params: CrossQueryParams) => void;
};

/**
 * Get the `CrossQuery` saved under `key` in `globalThis`, or create and save
 * it with `params`.
 *
 * A `CrossQuery` owns its cache: when a framework evaluates the module that
 * creates it more than once (dev server hot reloads, routes bundled
 * separately), every copy would have its own cache and load the same tables
 * again. This returns the same instance to all of them.
 *
 * `params` only apply when the instance is created: the ones of the next calls
 * are ignored, restart the process (or `close()` and `delete` it with
 * `deleteCrossQuery()`) to change them. Use one `key` per `CrossQuery`
 * you need (ie: per DuckDB connection or storage).
 *
 * @example
 * ```typescript
 * import { getOrCreateCrossQuery } from "@flowblade/sqlduck/cross-query";
 *
 * export const cross = getOrCreateCrossQuery("main", {
 *   duckdb: dsDuck,
 *   cache: { ttl: "5m" },
 * });
 * ```
 *
 * A warning is logged (once per datasource) when a later call passes another
 * `duckdb` than the one the instance was created with: the instance keeps the
 * first one, which is a stale (maybe closed) connection after a hot reload that
 * recreated it. `deleteCrossQuery()` then call again to use the new one.
 *
 * Use `options.onCreate` to be told when the instance is created, the `params`
 * of the next calls are ignored.
 *
 * @throws {Error} If `key` is empty or, when creating a new instance, `params`
 *   contain invalid `CrossQuery` configuration.
 */
export const getOrCreateCrossQuery = (
  key: string,
  params: CrossQueryParams,
  options?: GetOrCreateCrossQueryOptions
): CrossQuery => {
  if (key.trim() === "") {
    throw new Error("getOrCreateCrossQuery requires a non empty key");
  }
  const registry = getRegistry();
  const existing = registry.get(key);
  if (existing !== undefined) {
    const { duckdb } = params;
    if (
      duckdb !== existing.duckdb &&
      typeof duckdb === "object" &&
      !existing.warned.has(duckdb)
    ) {
      existing.warned.add(duckdb);
      (params.logger ?? sqlduckDefaultLogtapeLogger).warn(
        "getOrCreateCrossQuery('{key}') was called with another duckdb datasource or connection than the one the instance was created with, the first one is kept. After a hot reload it may be closed: close() and deleteCrossQuery('{key}') first to use the new one.",
        { key }
      );
    }
    return existing.cross;
  }
  const cross = new CrossQuery(params);
  registry.set(key, {
    cross,
    duckdb: params.duckdb,
    warned: new WeakSet(),
  });
  options?.onCreate?.(key, params);
  return cross;
};

/**
 * Forget the `CrossQuery` saved under `key`, the next
 * `getOrCreateCrossQuery()` creates a new one. It is not closed: call
 * `close()` to drop its cached tables.
 *
 * @returns `true` when there was one.
 */
export const deleteCrossQuery = (key: string): boolean =>
  getRegistry().delete(key);

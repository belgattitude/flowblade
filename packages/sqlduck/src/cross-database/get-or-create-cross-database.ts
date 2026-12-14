import { CrossDatabase } from "./cross-database.ts";
import type { CrossDatabaseParams } from "./types.ts";

/**
 * `Symbol.for` returns the same symbol in every copy of this module: a bundler
 * may duplicate the package (one copy per route, per hot reload...), the
 * instances are still shared.
 */
const REGISTRY = Symbol.for("@flowblade/sqlduck/cross-database/registry");

type Registry = Map<string, CrossDatabase>;

const getRegistry = (): Registry => {
  const holder = globalThis as unknown as { [REGISTRY]?: Registry };
  holder[REGISTRY] ??= new Map();
  return holder[REGISTRY];
};

/**
 * Get the `CrossDatabase` saved under `key` in `globalThis`, or create and save
 * it with `params`.
 *
 * A `CrossDatabase` owns its cache: when a framework evaluates the module that
 * creates it more than once (dev server hot reloads, routes bundled
 * separately), every copy would have its own cache and load the same tables
 * again. This returns the same instance to all of them.
 *
 * `params` only apply when the instance is created: the ones of the next calls
 * are ignored, restart the process (or `close()` and `delete` it with
 * `deleteCrossDatabase()`) to change them. Use one `key` per `CrossDatabase`
 * you need (ie: per DuckDB connection or storage).
 *
 * @example
 * ```typescript
 * import { getOrCreateCrossDatabase } from "@flowblade/sqlduck/cross-database";
 *
 * export const cross = getOrCreateCrossDatabase("main", {
 *   duckdb: dsDuck,
 *   cache: { ttl: "5m" },
 * });
 * ```
 */
export const getOrCreateCrossDatabase = (
  key: string,
  params: CrossDatabaseParams
): CrossDatabase => {
  if (key.trim() === "") {
    throw new Error("getOrCreateCrossDatabase requires a non empty key");
  }
  const registry = getRegistry();
  let cross = registry.get(key);
  if (cross === undefined) {
    cross = new CrossDatabase(params);
    registry.set(key, cross);
  }
  return cross;
};

/**
 * Forget the `CrossDatabase` saved under `key`, the next
 * `getOrCreateCrossDatabase()` creates a new one. It is not closed: call
 * `close()` to drop its cached tables.
 *
 * @returns `true` when there was one.
 */
export const deleteCrossDatabase = (key: string): boolean =>
  getRegistry().delete(key);

import type { DuckdbPriority } from "@flowblade/source-duckdb";
import type { SqlTag } from "@flowblade/sql-tag";

/**
 * Key of the `ExportableQuery` implemented by an object. `Symbol.for` returns
 * the same symbol in every copy of the package (a bundler may duplicate it).
 */
export const EXPORTABLE_QUERY = Symbol.for(
  "@flowblade/sqlduck/exportable-query"
);

/**
 * A query that prepares what it needs (ie: temporary tables) before being
 * exported, and cleans up afterwards. See `ExportCrossQuerySource`.
 */
export type ExportableQueryHandle = {
  /**
   * Prepare the query. The returned `sql` can be exported by the
   * `QueryExporter`, `release` must be called once the export is done,
   * whatever the outcome.
   *
   * It throws (`QErrors.QueryFailed`, or `QErrors.Aborted` when aborted with
   * `signal`) when the query can't be prepared.
   */
  open: (params: {
    signal?: AbortSignal | undefined;
    /** When it waits for a connection of a `DuckdbConnectionManager`. */
    priority?: DuckdbPriority | undefined;
    /**
     * The timeout of the export, already in the `signal`: it replaces the
     * default ones of the sources.
     */
    timeout?: number | undefined;
  }) => Promise<{
    sql: SqlTag<unknown[]>;
    /** A query lifecycle signal, such as a `CrossQuery` shutdown signal. */
    signal?: AbortSignal | undefined;
    /**
     * Run the export on the connection of the query, not on another one of the
     * manager: they could all be waiting for each other.
     */
    runInContext?: (<T>(fn: () => T) => T) | undefined;
    release: () => Promise<void>;
  }>;
};

/**
 * An object that can be given as `source` to the `QueryExporter`, ie: a
 * `CrossQueryStatement` built with `cross.queryBuilder`.
 */
export type ExportableQuery = {
  readonly [EXPORTABLE_QUERY]: ExportableQueryHandle;
};

export const isExportableQuery = (value: unknown): value is ExportableQuery => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const handle = (value as Partial<ExportableQuery>)[EXPORTABLE_QUERY];
  return (
    typeof handle === "object" &&
    handle !== null &&
    typeof handle.open === "function"
  );
};

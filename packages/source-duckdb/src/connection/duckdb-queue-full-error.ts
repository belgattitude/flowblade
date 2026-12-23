/**
 * Too many calls are already waiting for a connection of the manager, see its
 * `maxQueueSize`: the call was refused right away, and won't run later.
 * `query()` returns it as the `cause` of its "QUERY_FAILED" error,
 * `transaction()` of its "TRANSACTION_FAILED" one.
 *
 * Its own `cause` is the conflict when it refused the retry of one.
 *
 * @example
 * ```typescript
 * const { data, error } = await ds.query(query);
 * if (error?.cause instanceof DuckdbQueueFullError) {
 *   return new Response("Too busy", { status: 503 });
 * }
 * ```
 */
export class DuckdbQueueFullError extends Error {
  override readonly name = "DuckdbQueueFullError";
}

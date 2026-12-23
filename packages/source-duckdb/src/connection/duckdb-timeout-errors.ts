/**
 * No connection was available in time. `query()` returns it as the `cause` of
 * its "QUERY_FAILED" error.
 */
export class DuckdbAcquireTimeoutError extends Error {
  override readonly name = "DuckdbAcquireTimeoutError";
}

/**
 * A stream, a transaction or a callback held a connection for too long without
 * running anything on it. It's the `cause` of its "ABORTED" error.
 */
export class DuckdbIdleTimeoutError extends Error {
  override readonly name = "DuckdbIdleTimeoutError";
}

/* oxlint-disable promise/prefer-await-to-callbacks -- the events of the drivers */
import type {
  MysqlPoolConnection,
  MysqlStream,
  PostgresPoolClient,
} from "kysely";

import { type ConnectionWatch, watchConnection } from "./watch-connection.ts";

/** What Kysely uses of a `pg-cursor`. */
type PostgresCursor = {
  submit: unknown;
  read: (...args: unknown[]) => unknown;
  close: (...args: unknown[]) => unknown;
};

type MysqlStreamedQuery = ReturnType<MysqlPoolConnection["query"]>;

/** What `mysql2` has besides the types of Kysely. */
type WithEvents = {
  once: (event: string, listener: () => void) => unknown;
};
type MysqlReadable = MysqlStream &
  WithEvents & { destroy: (error: unknown) => unknown };

/** @internal */
export const watchPostgresClient = (
  client: PostgresPoolClient
): ConnectionWatch =>
  watchConnection(client, {
    error: (error) => error,
    end: () => new Error("The connection was closed"),
  });

/** @internal */
export const watchMysqlConnection = (
  connection: MysqlPoolConnection
): ConnectionWatch =>
  watchConnection(connection, {
    error: (error) =>
      error instanceof Error && "fatal" in error && error.fatal === true
        ? error
        : undefined,
  });

const isPostgresCursor = (query: unknown): query is PostgresCursor =>
  typeof query === "object" &&
  query !== null &&
  "submit" in query &&
  "read" in query &&
  typeof query.read === "function" &&
  "close" in query &&
  typeof query.close === "function";

type Pending = Pick<PromiseWithResolvers<unknown>, "reject" | "resolve">;

/** Settle the pending operation of a cursor when its connection is lost. */
const settleWhenLost = (
  operation: unknown,
  watch: ConnectionWatch,
  settle: (pending: Pending, error: unknown) => void
): unknown => {
  if (!(operation instanceof Promise)) {
    // called with a callback: not by Kysely
    return operation;
  }
  const { promise: lost, resolve, reject } = Promise.withResolvers<unknown>();
  const stop = watch.onLost((error) => {
    // the cursor goes first: it can know why, or have all its rows
    setImmediate(() => {
      settle({ resolve, reject }, error);
    });
  });
  const wait = async () => {
    try {
      return await Promise.race<unknown>([operation, lost]);
    } finally {
      stop();
    }
  };
  return wait();
};

/**
 * `pg-cursor` waits for an answer of the database to close, even when the
 * connection is lost: Kysely waits for it, and never throws the error of the
 * read. A read can miss the loss too, when it was receiving its last rows.
 *
 * @internal
 */
export const endLostCursor = (query: unknown, watch: ConnectionWatch): void => {
  if (!isPostgresCursor(query)) {
    return;
  }
  const { read, close } = query;
  query.read = (...args) =>
    settleWhenLost(read.apply(query, args), watch, ({ reject }, error) => {
      reject(error);
    });
  query.close = (...args) =>
    settleWhenLost(close.apply(query, args), watch, ({ resolve }) => {
      // nothing is left to close
      resolve(undefined);
    });
};

/**
 * `mysql2` tells the connection that it's lost, but not the stream, which waits
 * forever: see https://github.com/sidorares/node-mysql2/issues/3082.
 *
 * @internal
 */
export const endLostStream = (
  query: MysqlStreamedQuery,
  watch: ConnectionWatch
): MysqlStreamedQuery => {
  const { stream } = query;
  query.stream = (options) => {
    const rows = stream.call(query, options) as MysqlReadable;
    const stop = watch.onLost((error) => {
      rows.destroy(error);
    });
    // every row is received: they can still be read
    (query as MysqlStreamedQuery & WithEvents).once("end", stop);
    rows.once("close", stop);
    return rows;
  };
  return query;
};

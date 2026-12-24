import type { EventEmitter } from "node:events";

import type { EndQuery, StartedStream } from "./bind-stream.ts";

export type CancellableConnection = Pick<EventEmitter, "on" | "off"> & {
  /** MySQL: called back once the commands sent before it have ended. */
  ping?: (callback: () => void) => void;
  /** Set to make the pool of Knex replace the connection. */
  __knex__disposed?: unknown;
};

type Params = {
  database: "mysql" | "postgres";
  /**
   * How to end a query that still runs:
   * - `cancel`: ask the database,
   * - `replace`: leave it, the pool gets another connection,
   * - undefined: leave it. In a transaction, the next queries need the
   *   connection, and with Postgres they fail after a cancellation.
   */
  mode: "cancel" | "replace" | undefined;
  /** Cancel the query of a connection, from another connection. */
  cancelQuery: (connection: CancellableConnection) => Promise<unknown>;
  /** The query runs until its end, and keeps its connection. */
  onCancelFailed: (error: unknown) => void;
};

/**
 * Time given to the query to end, before each cancellation. A cursor closed
 * between two reads doesn't need any. The database ignores the ones received while
 * the query isn't running yet: Postgres prepares a cursor, then runs it.
 */
const END_DELAYS_MS = [100, 100, 200, 400, 800, 1600, 3200] as const;

/** `KILL QUERY` of MySQL and MariaDB: the connection is still usable. */
const MYSQL_QUERY_INTERRUPTED = 1317;

/** Time an ended query waits for its cancellation (ie: it can't connect). */
const CANCEL_WAIT_MS = 1000;

/** Doesn't keep the process alive. */
const waitFor = async (ms: number): Promise<false> => {
  const { promise, resolve } = Promise.withResolvers<false>();
  setTimeout(resolve, ms, false).unref();
  return await promise;
};

/**
 * End the streams of Postgres and MySQL, and stop them when the connection is
 * lost: their drivers don't tell it to the stream, which would wait forever.
 *
 * @internal
 */
export const endCancellableStream =
  ({ database, mode, cancelQuery, onCancelFailed }: Params) =>
  ({
    connection,
    stream,
    source,
  }: StartedStream<CancellableConnection>): EndQuery => {
    const lost = Promise.withResolvers<undefined>();
    const onLost = (cause?: Error & { errno?: unknown }) => {
      if (cause?.errno === MYSQL_QUERY_INTERRUPTED) {
        // the error of a closed stream goes to its connection: Knex would log a
        // connection error, and replace it
        connection.__knex__disposed = undefined;
        return;
      }
      const error = cause ?? new Error("The connection was lost");
      // Knex may only know it later
      connection.__knex__disposed ??= error;
      lost.resolve(undefined);
      if (source?.readableEnded !== true) {
        stream.destroy(error);
      }
    };
    connection.on("error", onLost);
    connection.on("end", onLost);

    const waitForEnd = async (): Promise<void> => {
      const { promise, resolve } = Promise.withResolvers<undefined>();
      if (database === "mysql") {
        // the stream is closed before the end of its query
        connection.ping?.(() => {
          resolve(undefined);
        });
      } else if (source?.closed === true) {
        resolve(undefined);
      } else {
        // closed once the connection is ready for another query
        source?.once("close", () => {
          resolve(undefined);
        });
      }
      await Promise.race([promise, lost.promise]);
    };

    /**
     * The connection is only given back once the cancellation is done: it must
     * not hit the next query.
     */
    const cancel = async (ended: Promise<void>): Promise<void> => {
      const isDone = await Promise.race([
        cancelQuery(connection).then(() => true),
        ended.then(async () => await waitFor(CANCEL_WAIT_MS)),
      ]);
      if (!isDone) {
        connection.__knex__disposed = new Error(
          "The cancellation of its query didn't end in time"
        );
      }
    };

    const endRunningQuery = async (): Promise<void> => {
      const ended = waitForEnd();
      try {
        for (const delayMs of END_DELAYS_MS) {
          // oxlint-disable-next-line no-await-in-loop -- one after the other
          if (await Promise.race([ended.then(() => true), waitFor(delayMs)])) {
            return;
          }
          if (mode === "replace") {
            connection.__knex__disposed = new Error("Its query was aborted");
            return;
          }
          // oxlint-disable-next-line no-await-in-loop -- one after the other
          await cancel(ended);
        }
        onCancelFailed(new Error("the query is still running"));
      } catch (error) {
        onCancelFailed(error);
      }
      await ended;
    };

    return async () => {
      if (
        mode !== undefined &&
        // the driver has read all the rows, or doesn't stream them
        source?.readableEnded === false
      ) {
        await endRunningQuery();
      }
      connection.off("error", onLost);
      connection.off("end", onLost);
    };
  };

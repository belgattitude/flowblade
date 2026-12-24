/* oxlint-disable promise/prefer-await-to-callbacks -- the events of the drivers */

type LostListener = (error: unknown) => void;

export type ConnectionWatch = {
  /**
   * Call `listener` once when the connection is lost, right away when it already
   * is.
   *
   * @returns a function to stop listening
   */
  onLost: (listener: LostListener) => () => void;
};

type EventSource = {
  on: (event: string, listener: (error?: unknown) => void) => unknown;
};

const isEventSource = (connection: object): connection is EventSource =>
  "on" in connection && typeof connection.on === "function";

/**
 * Tell when the connection of a driver is lost: `pg` and `mysql2` emit it on the
 * connection, but a stream waiting for its rows can miss it, and wait forever.
 *
 * It listens as long as the connection exists: without a listener, `pg` stops the
 * process when a connection in use is lost.
 *
 * @internal
 */
export const watchConnection = (
  connection: object,
  /** The error when the event means that the connection is lost. */
  events: Record<string, (error: unknown) => unknown>
): ConnectionWatch => {
  const listeners = new Set<LostListener>();
  let lost: { error: unknown } | undefined;

  // ie: a pool made for the tests, or another driver
  if (isEventSource(connection)) {
    for (const [event, getLostError] of Object.entries(events)) {
      connection.on(event, (cause) => {
        const error = getLostError(cause);
        if (error === undefined || lost !== undefined) {
          return;
        }
        lost = { error };
        for (const listener of listeners) {
          listener(error);
        }
        listeners.clear();
      });
    }
  }

  return {
    onLost: (listener) => {
      if (lost !== undefined) {
        listener(lost.error);
        return () => undefined;
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

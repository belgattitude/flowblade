import { AsyncLocalStorage } from "node:async_hooks";

import type { SQL } from "bun";

import type { BunSqlDatabase } from "./get-bun-sql-database.ts";
import { Mutex } from "./mutex.ts";

/** A connection that nothing else uses until its `release()`. */
export type BunSqlLease = {
  readonly client: SQL;
  readonly release: () => Promise<void>;
  /** Run the callback of a transaction, which holds the connection. */
  readonly run: <T>(fn: () => Promise<T>) => Promise<T>;
};

type Hold = { readonly connection: SQL; isReleased: boolean };

/** The transactions of the callback: one per database when they are nested. */
const holds = new AsyncLocalStorage<readonly Hold[]>();

/** One per SQLite connection, shared by all its datasources. */
const mutexes = new WeakMap<SQL, Mutex>();

const getMutex = (connection: SQL): Mutex => {
  let mutex = mutexes.get(connection);
  if (mutex === undefined) {
    mutex = new Mutex();
    mutexes.set(connection, mutex);
  }
  return mutex;
};

/**
 * SQLite has a single connection: what runs while a transaction is open is part
 * of it, so everything else waits for its end.
 */
const acquireSqlite = async (
  connection: SQL,
  signal: AbortSignal | undefined
): Promise<BunSqlLease> => {
  const current = (holds.getStore() ?? []).filter((hold) => !hold.isReleased);
  if (current.some((hold) => hold.connection === connection)) {
    // it would wait for the callback, which waits for it
    throw new Error(
      "The transaction of this callback uses the only connection of SQLite, run the queries with the transaction datasource"
    );
  }
  const releaseMutex = await getMutex(connection).acquire(signal);
  const hold: Hold = { connection, isReleased: false };
  return {
    client: connection,
    release: async () => {
      hold.isReleased = true;
      releaseMutex();
    },
    run: async (fn) => await holds.run([...current, hold], fn),
  };
};

const acquirePostgres = async (
  connection: SQL,
  signal: AbortSignal | undefined
): Promise<BunSqlLease> => {
  const client = await connection.reserve(
    signal === undefined ? undefined : { signal }
  );
  return {
    client,
    release: async () => {
      // Bun closes it when a transaction is still open
      await client.release();
    },
    run: async (fn) => await fn(),
  };
};

/**
 * Wait for a connection: one of the pool on Postgres, the only one on SQLite.
 *
 * @throws {unknown} the abort reason when `signal` aborts meanwhile
 * @throws {Error} on SQLite, in the callback of a transaction of this connection
 *
 * @internal
 */
export const acquireConnection = async (
  connection: SQL,
  database: BunSqlDatabase,
  signal: AbortSignal | undefined
): Promise<BunSqlLease> =>
  await (database === "sqlite"
    ? acquireSqlite(connection, signal)
    : acquirePostgres(connection, signal));

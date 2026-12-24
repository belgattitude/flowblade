import type { CompiledSql } from "@flowblade/sql-tag";
import type { SQL } from "bun";

/** What `Bun.sql` tells about a column, on Postgres only. */
export type BunSqlColumn = {
  name: string;
  /** Oid of the type */
  type: number;
};

export type BunSqlResult = {
  rows: unknown[];
  /** 0 for a `SELECT` */
  affectedRows: number;
  /** Ie: "SELECT", "COMMIT" */
  command: string | undefined;
  columns: readonly BunSqlColumn[] | undefined;
};

type RawResult = unknown[] & {
  count?: number | null;
  affectedRows?: number | null;
  command?: string | null;
  columns?: readonly BunSqlColumn[] | null;
};

/** Postgres has a result per statement, SQLite only has the first one. */
const getLastResult = (result: RawResult): RawResult =>
  typeof result.count !== "number" && Array.isArray(result.at(-1))
    ? (result.at(-1) as RawResult)
    : result;

/**
 * Run a statement on a connection. When `signal` aborts, Postgres is asked to
 * stop it: it then rejects with the error of the database, or still resolves
 * when it has ended first. SQLite blocks the thread, nothing can stop it.
 *
 * @throws {unknown} the error of the database, or the abort reason when `signal` is already aborted
 *
 * @internal
 */
export const runStatement = async (
  client: SQL,
  { sql, values }: CompiledSql,
  signal?: AbortSignal
): Promise<BunSqlResult> => {
  signal?.throwIfAborted();
  const query = client.unsafe<RawResult>(sql, values);
  const onAbort = () => {
    void query.cancel();
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const result = getLastResult(await query);
    return {
      // a plain array, without the properties added by Bun
      rows: [...result],
      affectedRows: result.affectedRows ?? 0,
      command: result.command ?? undefined,
      columns: result.columns ?? undefined,
    };
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
};

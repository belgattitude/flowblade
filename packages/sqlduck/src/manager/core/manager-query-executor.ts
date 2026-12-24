import type {
  DuckDBConnection,
  DuckDBMaterializedResult,
  DuckDBValue,
} from "@duckdb/node-api";
import {
  runOnConnection,
  withConnectionLock,
} from "@flowblade/source-duckdb/connection";
import type { Logger } from "@logtape/logtape";

import { getErrorMessage } from "../../utils/get-error-message.ts";

type DefaultRow = Awaited<
  ReturnType<DuckDBMaterializedResult["getRowObjectsJS"]>
>[number];

export class ManagerQueryExecutor {
  readonly #conn: DuckDBConnection;
  readonly #logger: Logger;
  readonly #className: string;

  constructor(
    conn: DuckDBConnection,
    className: string,
    params: { logger: Logger }
  ) {
    this.#conn = conn;
    this.#logger = params.logger;
    this.#className = className;
  }

  /**
   * Run a query and return its rows as JS objects, serialized with the connection lock
   *
   * @throws {Error} when the query fails, the original error is the cause
   */
  getRowObjectsJS = async <TRow extends object = DefaultRow>(
    name: string,
    rawSql: string,
    /**
     * Values of the `$1`, `$2`... parameters. Unlike `rawSql` they are never
     * logged: bind sensitive values instead of inlining them.
     */
    values?: DuckDBValue[],
    signal?: AbortSignal,
    /** Failures that aren't logged as errors, they are still thrown. */
    isExpected?: (error: unknown) => boolean
  ): Promise<TRow[]> => {
    const fnName = `${this.#className}.${name}`;
    const startTime = Date.now();
    try {
      const result = await withConnectionLock(
        this.#conn,
        () =>
          runOnConnection(this.#conn, signal, () =>
            this.#conn.runAndReadAll(rawSql, values)
          ),
        signal === undefined ? {} : { signal }
      );
      const timeMs = Date.now() - startTime;
      const data = result.getRowObjectsJS();
      this.#logger.debug("{name} in {timeMs}ms", {
        name: fnName,
        timeMs,
      });
      return data as TRow[];
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      const timeMs = Date.now() - startTime;
      const level = isExpected?.(error) === true ? "debug" : "error";
      this.#logger[level]('Failed to run "{name}" - {errorMessage}', {
        name: fnName,
        sql: rawSql,
        timeMs,
        errorMessage,
      });
      throw new Error(`Failed to run "${fnName}" - ${errorMessage}`, {
        cause: error,
      });
    }
  };
}

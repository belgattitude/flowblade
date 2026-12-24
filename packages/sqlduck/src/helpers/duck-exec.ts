import type {
  DuckDBConnection,
  DuckDBMaterializedResult,
} from "@duckdb/node-api";
import {
  runOnConnection,
  withConnectionLock,
} from "@flowblade/source-duckdb/connection";

type GenericJSRowObject = Awaited<
  ReturnType<DuckDBMaterializedResult["getRowObjectsJS"]>
>[number];
type GenericJsonRowObject = Awaited<
  ReturnType<DuckDBMaterializedResult["getRowObjectsJson"]>
>[number];

export class DuckExec {
  readonly #conn: DuckDBConnection;
  constructor(duckConn: DuckDBConnection) {
    this.#conn = duckConn;
  }
  readonly #run = async (sql: string): Promise<DuckDBMaterializedResult> =>
    await withConnectionLock(this.#conn, () =>
      runOnConnection(this.#conn, undefined, () => this.#conn.run(sql))
    );
  getRowObjectJS = async <T extends GenericJSRowObject[]>(
    sql: string
  ): Promise<T> => {
    const res = await this.#run(sql);
    return (await res.getRowObjectsJS()) as T;
  };
  getRowObjectJson = async <T extends GenericJSRowObject[]>(
    sql: string
  ): Promise<T> => {
    const res = await this.#run(sql);
    return (await res.getRowObjectsJson()) as T;
  };
  /**
   * Return the only row, or null when there are none
   *
   * @throws {Error} when there is more than one row
   */
  getOneRowObjectJS = async <T extends GenericJSRowObject>(
    sql: string
  ): Promise<T | null> => {
    const rows = await this.getRowObjectJS(sql);
    if (rows.length === 0) {
      return null;
    }
    this.#ensureOneRow(rows);
    return rows[0] as T;
  };
  /**
   * Return the only row as JSON, or null when there are none
   *
   * @throws {Error} when there is more than one row
   */
  getOneRowObjectJson = async <T extends GenericJsonRowObject>(
    sql: string
  ): Promise<T | null> => {
    const rows = await this.getRowObjectJson(sql);
    if (rows.length === 0) {
      return null;
    }
    this.#ensureOneRow(rows);
    return rows[0] as T;
  };

  /**
   * @throws {Error} when there is more than one row
   */
  readonly #ensureOneRow = (
    rows: GenericJSRowObject[] | GenericJsonRowObject[]
  ): void => {
    if (rows.length > 1) {
      throw new Error("Expected one row, but got multiple rows");
    }
  };
}

import "server-only";
import type { DuckdbDatasource } from "@flowblade/source-duckdb";
import { sql } from "@flowblade/sql-tag";

export interface CrossQueryTable {
  /** Full name, e.g. "_cache_brands_<key>_k3j9x0a" */
  name: string;
  /**
   * - `cached`: kept between the calls (`cache` option of a source) until its
   *   ttl is over or it is invalidated,
   * - `temporary`: loaded for a call in progress, dropped when it ends.
   */
  kind: "cached" | "temporary";
  /** Name of the source it was materialized from, e.g. "brands" */
  alias: string;
  database: string;
  schema: string;
  /**
   * Where the table lives: `memory` (the database has no file, lost on
   * restart) or `disk` (a temporary database, `storage: { directory }`)
   */
  storage: "memory" | "disk";
  /** File of the database, null in memory */
  path: string | null;
  /** Estimated by DuckDB (`estimated_size`), not an exact count */
  estimatedRows: number;
  columns: number;
}

export interface CrossQueryStorage {
  database: string;
  storage: "memory" | "disk";
  path: string | null;
  /** Size of the database file, e.g. "1.2 MiB", "0 bytes" in memory */
  fileSize: string;
  /** Write ahead log of the file, e.g. "8.0 KiB" */
  walSize: string;
}

export interface CrossQueryMemory {
  /** Memory DuckDB uses (all the databases), e.g. "519.9 KiB" */
  usage: string;
  limit: string;
}

interface TableRow {
  name: string;
  database: string;
  schema: string;
  path: string | null;
  estimatedRows: number;
  columns: number;
}

/**
 * Tables are named `_cache_<alias>_<key>_<random>` (the key has 25 characters)
 * or `_mat_<alias>_<random>` by `CrossQuery` of `@flowblade/sqlduck`.
 */
export const parseCrossQueryTableName = (
  name: string
): Pick<CrossQueryTable, "alias" | "kind"> | undefined => {
  const match = /^_(?:cache_(.+)_[\da-z]{25}|mat_(.+))_[^_]+$/.exec(name);
  if (match === null) {
    return undefined;
  }
  const [, cached, temporary = ""] = match;
  return cached === undefined
    ? { alias: temporary, kind: "temporary" }
    : { alias: cached, kind: "cached" };
};

/** The tables `CrossQuery` currently holds in DuckDB */
export class CrossQueryTablesRepo {
  readonly #ds: DuckdbDatasource;
  readonly clsName = "CrossQueryTablesRepo";
  constructor(ds: DuckdbDatasource) {
    this.#ds = ds;
  }

  getTables = async (): Promise<CrossQueryTable[]> => {
    const result = await this.#ds.query(
      sql<TableRow>`
        select
          t.table_name as name,
          t.database_name as database,
          t.schema_name as schema,
          d.path as path,
          t.estimated_size::DOUBLE as "estimatedRows",
          t.column_count::INTEGER as columns
        from duckdb_tables() t
        join duckdb_databases() d on d.database_name = t.database_name
        where regexp_matches(t.table_name, '^_(mat|cache)_.+_[^_]+$')
        order by t.table_name
      `,
      { name: `${this.clsName}::tables` }
    );
    if (result.error) {
      throw new Error(result.error.message);
    }
    return (result.data ?? []).flatMap((row) => {
      const parsed = parseCrossQueryTableName(row.name);
      return parsed === undefined
        ? []
        : [
            {
              ...row,
              ...parsed,
              storage: row.path === null ? "memory" : "disk",
            },
          ];
    });
  };

  /** The databases holding the tables, and the memory DuckDB uses */
  getStorage = async (
    databases: readonly string[]
  ): Promise<{
    databases: CrossQueryStorage[];
    memory: CrossQueryMemory | undefined;
  }> => {
    const result = await this.#ds.query(
      sql<{
        database: string;
        path: string | null;
        fileSize: string | null;
        walSize: string | null;
        memoryUsage: string | null;
        memoryLimit: string | null;
      }>`
        select
          d.database_name as database,
          d.path as path,
          s.database_size as "fileSize",
          s.wal_size as "walSize",
          s.memory_usage as "memoryUsage",
          s.memory_limit as "memoryLimit"
        from duckdb_databases() d
        left join pragma_database_size() s on s.database_name = d.database_name
        order by d.database_name
      `,
      { name: `${this.clsName}::storage` }
    );
    if (result.error) {
      throw new Error(result.error.message);
    }
    const rows = result.data ?? [];
    const withMemory = rows.find((row) => row.memoryUsage !== null);
    return {
      databases: rows
        .filter((row) => databases.includes(row.database))
        .map((row) => {
          return {
            database: row.database,
            storage: row.path === null ? "memory" : "disk",
            path: row.path,
            fileSize: row.fileSize ?? "0 bytes",
            walSize: row.walSize ?? "0 bytes",
          };
        }),
      memory:
        withMemory === undefined
          ? undefined
          : {
              usage: withMemory.memoryUsage ?? "",
              limit: withMemory.memoryLimit ?? "",
            },
    };
  };
}

import type {
  DuckdbDatasource,
  DuckdbPriority,
} from "@flowblade/source-duckdb";
import type { SqlTag } from "@flowblade/sql-tag";
import type { Logger } from "@logtape/logtape";

import type { KyselyQueryWithZodSchema } from "../integrations/kysely/kysely-query-with-zod-schema.ts";
import type { LoadMode, LoadStrategy } from "../loader/types.ts";
import type { Table } from "../objects/table.ts";
import type { ExportableQuery } from "./exportable-query.ts";

/**
 * CSV export options.
 *
 * @example
 * ```typescript
 * const format: CsvExportFormat = {
 *   type: "csv",
 *   header: true,
 *   delimiter: ";",
 *   nullString: "N/A",
 *   timestampFormat: "%Y-%m-%d %H:%M:%S",
 *   compression: "gzip",
 * };
 * ```
 */
export type CsvExportFormat = {
  type: "csv";
  header?: boolean;
  delimiter?: string;
  quote?: string;
  escape?: string;
  nullString?: string;
  /** DuckDB strftime format of DATE columns, ie: `%d/%m/%Y` */
  dateFormat?: string;
  /** DuckDB strftime format of TIMESTAMP columns, ie: `%Y-%m-%d %H:%M:%S` */
  timestampFormat?: string;
  compression?: "none" | "gzip" | "zstd";
};

/**
 * Parquet export options.
 *
 * @example
 * ```typescript
 * const format: ParquetExportFormat = {
 *   type: "parquet",
 *   compression: "zstd",
 *   rowGroupSize: 100_000,
 * };
 * ```
 */
export type ParquetExportFormat = {
  type: "parquet";
  compression?:
    | "uncompressed"
    | "snappy"
    | "gzip"
    | "zstd"
    | "brotli"
    | "lz4"
    | "lz4_raw";
  rowGroupSize?: number;
  preserveOrder?: boolean;
};

/**
 * Excel (XLSX) export options.
 *
 * @example
 * ```typescript
 * const format: ExcelExportFormat = {
 *   type: "excel",
 *   header: true,
 *   sheet: "Users",
 * };
 * ```
 */
export type ExcelExportFormat = {
  type: "excel";
  header?: boolean;
  sheet?: string;
  sheetRowLimit?: number;
};

export type ExportFormat =
  | CsvExportFormat
  | ParquetExportFormat
  | ExcelExportFormat;

/**
 * Default options of the `QueryExporter` methods, keyed by method name.
 */
export type QueryExporterDefaultOptions = {
  toResponse?: Pick<
    ToResponseParams,
    "directory" | "idleTimeoutMs" | "maxStreamTimeMs"
  >;
};

export type QueryExporterParams = {
  /** Datasource used to run the export queries. */
  datasource: DuckdbDatasource;
  /**
   * Default options, keyed by method name. The options passed per call win.
   *
   * @example
   * ```typescript
   * const exporter = new QueryExporter({
   *   datasource,
   *   defaultOptions: {
   *     toResponse: {
   *       directory: "/var/tmp/exports",
   *       idleTimeoutMs: 30_000, // 30 seconds
   *       maxStreamTimeMs: 10 * 60_000, // 10 minutes
   *     },
   *   },
   * });
   * ```
   */
  defaultOptions?: QueryExporterDefaultOptions;
  /**
   * Optional logtape/logger to use for logging export timings and failures.
   * If not provided, a default logger will be used.
   * @see {@link https://github.com/logtape/logtape}
   */
  logger?: Logger;
};

/**
 * Export a DuckDB query.
 *
 * @example
 * ```typescript
 * await exporter.toFile({
 *   sql: sql`SELECT id, name FROM user WHERE active = ${true}`,
 *   format: { type: "parquet" },
 *   file: "/data/exports/users.parquet",
 * });
 * ```
 */
export type ExportSqlSource = {
  /** Query to export, must be valid as a DuckDB query expression (typically a SELECT). */
  sql: SqlTag<unknown[]>;
  source?: never;
  materialization?: never;
};

/**
 * Export a Kysely query from another database (mssql, postgres...). Its rows
 * are streamed into a temporary DuckDB table, exported, then the table is
 * dropped whatever the outcome.
 *
 * @example
 * ```typescript
 * import { KyselyQueryWithZodSchema } from "@flowblade/sqlduck/kysely";
 * import * as z from "zod";
 *
 * await exporter.toFile({
 *   source: new KyselyQueryWithZodSchema({
 *     query: db.selectFrom("user").select(["id", "name"]),
 *     // Creates the temporary table, must match the selected columns
 *     schema: z.strictObject({ id: z.int32(), name: z.string() }),
 *   }),
 *   format: { type: "parquet" },
 *   file: "/data/exports/users.parquet",
 * });
 * ```
 */
export type ExportKyselySource = {
  /** Kysely query to export, with the zod schema of its rows. */
  source: KyselyQueryWithZodSchema;
  sql?: never;
  /**
   * Where the temporary table is created. Defaults to the connection's
   * current database and schema.
   *
   * @example
   * ```typescript
   * // Keeps large exports out of the in-memory database
   * // (after ATTACH 'scratch.duckdb' AS scratch)
   * materialization: { database: "scratch" }
   * ```
   */
  materialization?: {
    /** ie: an attached file database */
    database?: string;
    /** Must already exist */
    schema?: string;
    /**
     * How the rows of the Kysely query are written into the temporary table.
     * Any `LoadStrategy` can be given. The query is streamed with the
     * strategy's `chunkSize`.
     * @default ChunkAppenderStrategy
     *
     * @example
     * ```typescript
     * materialization: { strategy: new NativeChunkAppenderStrategy() }
     * ```
     */
    strategy?: LoadStrategy;
  };
};

/**
 * Export a cross query, ie: a statement built with `cross.queryBuilder` that
 * joins several databases in DuckDB. Its sources are materialized before the
 * export and the temporary tables dropped afterwards, whatever the outcome.
 * The `signal` of the export also stops the materialization.
 *
 * @example
 * ```typescript
 * const statement = cross.queryBuilder
 *   .with({ users, orders })
 *   .sql(({ ref }) => sql`SELECT u.name, o.total FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id`);
 *
 * await exporter.toFile({
 *   source: statement,
 *   format: { type: "parquet" },
 *   file: "/data/exports/totals.parquet",
 * });
 * ```
 */
export type ExportCrossQuerySource = {
  /** A statement built with `cross.queryBuilder`. */
  source: ExportableQuery;
  sql?: never;
  materialization?: never;
};

/** What to export and how to run it, shared by all the `QueryExporter` methods. */
export type ExportSourceParams = (
  | ExportSqlSource
  | ExportKyselySource
  | ExportCrossQuerySource
) & {
  /**
   * Rewrite the query in SQL before it is exported, typically by wrapping it
   * to filter, order or add computed columns. Runs inside DuckDB: no row goes
   * through JavaScript. Applied before `selectColumns`. With a Kysely
   * `source`, the query received is a SELECT of its temporary table.
   *
   * @example
   * ```typescript
   * await exporter.toFile({
   *   sql: sql`SELECT id, name FROM user WHERE active = ${true}`,
   *   format: { type: "csv", header: true },
   *   file: "/data/exports/users.csv",
   *   // Adds a column and orders the rows, parameters are preserved
   *   mapQuery: (query) =>
   *     sql`SELECT *, upper(name) AS name_uc FROM (${query}) ORDER BY id`,
   * });
   * ```
   */
  mapQuery?: ExportQueryMapper;
  /**
   * Pick, reorder and rename the exported columns. Keys are the column names
   * of the query (after `mapQuery`), values are their names in the export.
   * Only the listed columns are exported, in the order of the keys (as
   * JavaScript orders object keys: integer-like names such as `"1"` come
   * first).
   *
   * @example
   * ```typescript
   * await exporter.toFile({
   *   sql: sql`SELECT id, name, password FROM user`,
   *   format: { type: "csv", header: true },
   *   file: "/data/exports/users.csv",
   *   // Exports "Name" then "User ID", `password` is dropped
   *   selectColumns: { name: "Name", id: "User ID" },
   * });
   * ```
   */
  selectColumns?: ExportColumnSelection;
  /**
   * Cancels the export.
   *
   * @example
   * ```typescript
   * await exporter.toFile({
   *   sql: sql`SELECT * FROM big_table`,
   *   format: { type: "parquet" },
   *   file: "/data/exports/big.parquet",
   *   signal: request.signal,
   * });
   * ```
   */
  signal?: AbortSignal;
  /**
   * Cancels the export after this number of milliseconds, loading its `source`
   * included. Can be combined with `signal`, the first one to abort wins.
   * Reading the response of `toResponse()` isn't included, see
   * `idleTimeoutMs` and `maxStreamTimeMs`.
   *
   * No timeout by default: the `defaultOptions.query.timeout` of the datasource
   * doesn't apply to the exports.
   */
  timeout?: number;
  /**
   * Priority of the export when it waits for a connection of a
   * `DuckdbConnectionManager`: the highest is served first. Not used with a
   * single connection.
   *
   * Defaults to the `priority` of the datasource.
   */
  priority?: DuckdbPriority;
};

/** Parameters shared by the methods writing a file format. */
export type ExportQueryParams = ExportSourceParams & {
  format: ExportFormat;
};

export type ToTableParams = ExportSourceParams & {
  /**
   * Table to write, in the current database and schema unless it has its own:
   * an attached database, in memory or in a file. The schema must exist.
   *
   * @example
   * ```typescript
   * // after ATTACH '/data/reporting.duckdb' AS reporting
   * const table = new Table({ name: "totals", database: "reporting" });
   * ```
   */
  table: Table;
  /**
   * What happens when the table exists, the names are the ones of the
   * `DuckTableLoader`:
   *
   * - `create`: it fails, nothing is written
   * - `createOrReplace`: it's replaced once the query is complete, without its
   *   constraints and indexes. A failure keeps the previous table
   * - `createIfNotExists`: the rows are added
   * - `append`: the rows are added, it fails when the table doesn't exist
   *
   * The rows are added by column name, whatever their order: a missing column
   * gets its default value, an unknown one fails.
   *
   * @default "create"
   */
  mode?: LoadMode;
};

export type ToFileParams = ExportQueryParams & {
  /**
   * Destination file, replaced if it already exists. Its directory must
   * exist. A relative path is resolved from the current working directory.
   */
  file: string;
};

export type ToObjectStorageParams = ExportQueryParams & {
  /**
   * Destination url, replaced if it already exists. Its container or bucket
   * must exist, and a DuckDB secret must give access to it. Supported
   * schemes: `az://`, `azure://`, `abfs://`, `abfss://` (Azure), `s3://`,
   * `gs://`, `gcs://` (Google Cloud Storage) and `r2://` (Cloudflare R2).
   *
   * @example
   * ```typescript
   * const azure = "az://container/2026/users.parquet";
   * const s3 = "s3://bucket/2026/users.parquet";
   * ```
   */
  url: string;
};

export type ToResponseParams = ExportQueryParams & {
  /**
   * Download filename sent in the Content-Disposition header.
   * Defaults to `export.<extension>` (ie: `export.csv`, `export.csv.gz`).
   */
  filename?: string;
  /**
   * Existing directory in which the temporary file backing the response is
   * created. It needs enough space for the exports being downloaded. Set it
   * for all the responses with the `defaultOptions.toResponse` of the exporter.
   *
   * @default os.tmpdir()
   */
  directory?: string;
  /**
   * Additional response headers (ie: Cache-Control). Content-Type,
   * Content-Length and Content-Disposition are always set by the exporter.
   *
   * @example
   * ```typescript
   * const response = await exporter.toResponse({
   *   sql: sql`SELECT id, name FROM user`,
   *   format: { type: "csv" },
   *   headers: { "Cache-Control": "no-store" },
   * });
   * ```
   */
  headers?: HeadersInit;
  /**
   * Maximum time in milliseconds the response body can wait to be read,
   * before its first read as well as between two reads. An unread or stalled
   * response then fails and its temporary file is removed. `Infinity`
   * disables this safety net. Set it for all the responses with the
   * `defaultOptions.toResponse` of the exporter.
   *
   * @example
   * ```typescript
   * const response = await exporter.toResponse({
   *   sql: sql`SELECT id, name FROM user`,
   *   format: { type: "csv" },
   *   // Slow clients may stall up to 5 minutes between two reads
   *   idleTimeoutMs: 5 * 60_000, // 5 minutes
   * });
   * ```
   *
   * @default 60_000 (60 seconds)
   */
  idleTimeoutMs?: number;
  /**
   * Maximum time in milliseconds to read the whole response body: bounds a
   * client reading very slowly without ever stopping, which `idleTimeoutMs`
   * doesn't. The response then fails and its temporary file is removed.
   * `Infinity` disables this safety net. Set it for all the responses with the
   * `defaultOptions.toResponse` of the exporter.
   *
   * @default 1_800_000 (30 minutes)
   */
  maxStreamTimeMs?: number;
  /**
   * Cancels the query, then the streaming of the response once it is
   * returned: the body fails with the abort reason and its temporary file is
   * removed, whether it was read or not.
   *
   * @example
   * ```typescript
   * // Stops the query and the download when the client disconnects
   * const response = await exporter.toResponse({
   *   sql: sql`SELECT id, name FROM user`,
   *   format: { type: "csv" },
   *   signal: request.signal,
   * });
   * ```
   */
  signal?: AbortSignal;
};

/**
 * Receives the query to export and returns the query to export instead.
 *
 * @example
 * ```typescript
 * const onlyRecent: ExportQueryMapper = (query) =>
 *   sql`SELECT * FROM (${query}) WHERE created_at >= ${"2026-01-01"}`;
 * ```
 */
export type ExportQueryMapper = (query: SqlTag<unknown[]>) => SqlTag<unknown[]>;

/**
 * Maps a column name of the query to its name in the export.
 *
 * @example
 * ```typescript
 * const columns: ExportColumnSelection = { id: "User ID", name: "Name" };
 * ```
 */
export type ExportColumnSelection = Record<string, string>;

/** Description of a file written by `QueryExporter.toFile()`. */
export type ExportedFile = {
  /** Absolute path of the file. */
  path: string;
  /** Name of the file, including its extension. */
  filename: string;
  /** Content-Type of the (uncompressed) format. */
  contentType: string;
  /** Compression applied to the file, when requested in the format. */
  contentEncoding?: "gzip" | "zstd";
  /** File size in bytes. */
  sizeBytes: number;
  /** Number of exported rows. */
  rowCount: number;
  /** Total export time in milliseconds. */
  timeMs: number;
};

/** Description of the rows written by `QueryExporter.toTable()`. */
export type ExportedTable = {
  /** The table, as given. */
  table: Table;
  /** Number of rows written, without the ones the table already had. */
  rowCount: number;
  /** Total export time in milliseconds. */
  timeMs: number;
};

/** Description of an object written by `QueryExporter.toObjectStorage()`. */
export type ExportedObject = {
  /** Url of the object, as given. */
  url: string;
  /** Content-Type of the (uncompressed) format. */
  contentType: string;
  /** Compression applied to the object, when requested in the format. */
  contentEncoding?: "gzip" | "zstd";
  /** Number of exported rows. */
  rowCount: number;
  /** Total export time in milliseconds. */
  timeMs: number;
};

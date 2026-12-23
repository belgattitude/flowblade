import { mkdtemp, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createQuerySignal } from "@flowblade/core/datasource";
import type {
  DuckdbDatasource,
  DuckdbPriorityOptions,
} from "@flowblade/source-duckdb";
import { sql as sqlTag, type SqlTag } from "@flowblade/sql-tag";
import type { Logger } from "@logtape/logtape";

import {
  createMaterializedTable,
  dropTableQuietly,
  getInvalidMaterializationTarget,
  loadKyselyQueryIntoTable,
} from "../integrations/kysely/materialize-kysely-query.ts";
import { sqlduckDefaultLogtapeLogger } from "../logger/sqlduck-default-logtape-logger.ts";
import { getErrorMessage } from "../utils/get-error-message.ts";
import { isInTransaction } from "../utils/is-in-transaction.ts";
import { waitForDrop } from "../utils/wait-for-drop.ts";
import {
  assertTableMode,
  compileTableQueries,
} from "./compile-table-queries.ts";
import { createAttachmentDisposition } from "./content-disposition.ts";
import {
  compileCopyQuery,
  getFormatInfo,
  validateFormat,
} from "./export-format.ts";
import {
  EXPORTABLE_QUERY,
  type ExportableQueryHandle,
  isExportableQuery,
} from "./exportable-query.ts";
import {
  createTemporaryFileStream,
  type TemporaryFileStreamOutcome,
} from "./temporary-file-stream.ts";
import type {
  ExportedFile,
  ExportedObject,
  ExportedTable,
  ExportQueryParams,
  ExportSourceParams,
  QueryExporterParams,
  ToFileParams,
  ToObjectStorageParams,
  ToResponseParams,
  ToTableParams,
} from "./types.ts";

/**
 * Return the path when it's not blank.
 *
 * @throws {Error} when the path is empty or blank
 */
const assertPath = (name: string, value: string): string => {
  if (value.trim().length === 0) {
    throw new Error(`${name} must be a non-empty path`);
  }
  return value;
};

/**
 * Remove a file or directory, returning the failure message instead of throwing.
 */
const removePath = async (target: string): Promise<string | null> => {
  try {
    await rm(target, { recursive: true, force: true });
    return null;
  } catch (error) {
    return getErrorMessage(error);
  }
};

const getPriority = ({
  priority,
}: Pick<ExportSourceParams, "priority">): DuckdbPriorityOptions =>
  priority === undefined ? {} : { priority };

/** The default timeout of the datasource is for its queries, an export can be much longer. */
const exportQueryOptions = {
  name: "sqlduck.export",
  timeout: Infinity,
} as const;

/** Writes the query somewhere, and returns its number of rows. */
type WriteQuery = (
  query: SqlTag<unknown[]>,
  signal: AbortSignal | undefined
) => Promise<number>;

const callNow = <T>(fn: () => T): T => fn();

/**
 * Text of the exported query for the logs, without its parameter values. Never
 * throws: a failure is logged before the cleanup of the export.
 */
const getQueryText = (params: ExportSourceParams): string => {
  if (params.source === undefined) {
    try {
      return params.sql.compile({ dialect: "duckdb" }).sql;
    } catch {
      return "(invalid query)";
    }
  }
  if (isExportableQuery(params.source)) {
    return "(cross query)";
  }
  try {
    return params.source.getQuery().compile().sql;
  } catch {
    return "(kysely source)";
  }
};

const elapsedMs = (since: number): number =>
  Math.round(performance.now() - since);

// A compressed export is downloaded as is: no Content-Encoding is sent, the
// browser would otherwise decompress a file named `.gz` / `.zst`.
const compressedContentTypes = {
  gzip: "application/gzip",
  zstd: "application/zstd",
} as const;

type ResponseTimeouts = Pick<
  ToResponseParams,
  "idleTimeoutMs" | "maxStreamTimeMs"
>;

const DEFAULT_IDLE_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_STREAM_TIME_MS = 30 * 60_000;

/**
 * The timeouts of a response: the ones of the call, then the ones of the
 * exporter.
 *
 * @throws {RangeError} when a timeout isn't a positive number, or can never be reached
 */
const resolveResponseTimeouts = (
  params?: ResponseTimeouts,
  defaults?: ResponseTimeouts
): Required<ResponseTimeouts> => {
  const idleTimeoutMs =
    params?.idleTimeoutMs ?? defaults?.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  if (!(idleTimeoutMs > 0)) {
    throw new RangeError("idleTimeoutMs must be a positive number");
  }
  const maxStreamTimeMs =
    params?.maxStreamTimeMs ??
    defaults?.maxStreamTimeMs ??
    DEFAULT_MAX_STREAM_TIME_MS;
  if (!(maxStreamTimeMs > 0)) {
    throw new RangeError("maxStreamTimeMs must be a positive number");
  }
  // one for the call and the other one in the constructor can differ
  if (
    params?.idleTimeoutMs !== undefined &&
    params.maxStreamTimeMs !== undefined &&
    // disabled, only the other one is wanted
    idleTimeoutMs !== Infinity &&
    idleTimeoutMs > maxStreamTimeMs
  ) {
    throw new RangeError(
      `idleTimeoutMs (${idleTimeoutMs}) can't be longer than maxStreamTimeMs (${maxStreamTimeMs}), which would end the response first`
    );
  }
  return { idleTimeoutMs, maxStreamTimeMs };
};

/**
 * Merge the `timeout` of an export into its `signal`.
 *
 * @throws {RangeError} when the timeout is invalid
 */
const withTimeoutSignal = <TParams extends ExportSourceParams>(
  params: TParams
): TParams => {
  if (params.timeout === undefined) {
    return params;
  }
  const signal = createQuerySignal({
    options: params,
    defaultTimeout: undefined,
  });
  return signal === undefined ? params : { ...params, signal };
};

// DuckDB extension handling each object storage url scheme
const objectStorageExtensions = {
  az: "azure",
  azure: "azure",
  abfs: "azure",
  abfss: "azure",
  s3: "httpfs",
  gs: "httpfs",
  gcs: "httpfs",
  r2: "httpfs",
} as const;

/**
 * DuckDB extension required by the scheme of an object storage url.
 *
 * @throws {Error} when the url isn't an object storage url of a supported scheme
 */
const getObjectStorageExtension = (url: string): "azure" | "httpfs" => {
  const scheme = /^([a-z][\da-z]*):\/\/./i.exec(url)?.[1]?.toLowerCase();
  if (scheme !== undefined && Object.hasOwn(objectStorageExtensions, scheme)) {
    return objectStorageExtensions[
      scheme as keyof typeof objectStorageExtensions
    ];
  }
  throw new Error(
    `url must be an object storage url (${Object.keys(objectStorageExtensions)
      .map((supported) => `${supported}://`)
      .join(", ")}), use toFile() for local files`
  );
};

const responseOutcomeLogLevels = {
  completed: "debug",
  cancelled: "debug",
  aborted: "warning",
  timeout: "warning",
  failed: "error",
} as const satisfies Record<TemporaryFileStreamOutcome, string>;

/**
 * Export parameterized DuckDB queries, with one method per persistence
 * strategy: `toFile()` writes a local file you own, `toObjectStorage()`
 * uploads to Azure Blob Storage, S3, GCS or R2, `toResponse()` returns a
 * web `Response` streaming a temporary file removed once sent and `toTable()`
 * writes a DuckDB table.
 *
 * DuckDB writes the exports itself: rows never go through JavaScript. The
 * query is a DuckDB one (`sql`), or a Kysely query of another database
 * (`source`) materialized in a temporary DuckDB table for the export.
 *
 * @example
 * ```typescript
 * import { DuckDBInstance } from "@duckdb/node-api";
 * import { DuckdbDatasource, sql } from "@flowblade/source-duckdb";
 * import { QueryExporter } from "@flowblade/sqlduck/export";
 *
 * const instance = await DuckDBInstance.create(":memory:");
 * const conn = await instance.connect();
 * const exporter = new QueryExporter({
 *   datasource: new DuckdbDatasource({ connection: conn }),
 * });
 * const query = sql`SELECT id, name FROM user WHERE active = ${true}`;
 *
 * // A local file you own
 * const file = await exporter.toFile({
 *   sql: query,
 *   format: { type: "parquet" },
 *   file: "/data/exports/users.parquet",
 * });
 *
 * // An object in Azure Blob Storage, S3, GCS or R2
 * const object = await exporter.toObjectStorage({
 *   sql: query,
 *   format: { type: "parquet" },
 *   url: "az://exports/users.parquet",
 * });
 *
 * // A download, streamed from a temporary file removed once sent
 * const response = await exporter.toResponse({
 *   sql: query,
 *   format: { type: "csv", header: true },
 *   filename: "users.csv",
 * });
 *
 * // A table of the DuckDB instance
 * const table = await exporter.toTable({
 *   sql: query,
 *   table: new Table({ name: "active_user" }),
 * });
 * ```
 */
export class QueryExporter {
  readonly #datasource: DuckdbDatasource;
  readonly #logger: Logger;
  readonly #responseTimeouts: Required<ResponseTimeouts>;
  readonly #responseDirectory: string | undefined;
  // Extensions already installed and loaded through this exporter
  readonly #ensuredExtensions = new Set<string>();

  /**
   * @throws {RangeError} when a default timeout isn't a positive number
   * @throws {Error} when the default directory is empty or blank
   */
  constructor(params: QueryExporterParams) {
    this.#datasource = params.datasource;
    this.#logger = params.logger ?? sqlduckDefaultLogtapeLogger;
    this.#responseTimeouts = resolveResponseTimeouts(
      params.defaultOptions?.toResponse
    );
    const directory = params.defaultOptions?.toResponse?.directory;
    this.#responseDirectory =
      directory === undefined ? undefined : assertPath("directory", directory);
  }

  /**
   * Export a query to the given file, replacing it if it exists. The export
   * is written next to the destination and renamed once complete: a failed
   * export leaves no partial file and keeps an existing file untouched.
   *
   * XLSX export uses DuckDB's Excel extension, which may need to be downloaded
   * the first time it is used.
   *
   * @throws {unknown} If format/path validation, DuckDB export, file I/O or
   *   aborting the operation fails. The underlying error or abort reason is
   *   propagated.
   *
   * @example
   * ```typescript
   * const file = await exporter.toFile({
   *   sql: sql`SELECT id, name FROM user WHERE active = ${true}`,
   *   format: { type: "csv", header: true, compression: "gzip" },
   *   file: "/data/exports/users.csv.gz",
   * });
   *
   * console.log(file.path); // "/data/exports/users.csv.gz"
   * console.log(file.rowCount, file.sizeBytes, file.timeMs);
   * ```
   */
  toFile = async (fileParams: ToFileParams): Promise<ExportedFile> => {
    const timeStart = performance.now();
    const params = withTimeoutSignal(fileParams);
    const { format, signal } = params;
    validateFormat(format);
    const filePath = path.resolve(assertPath("file", params.file));
    const filename = path.basename(filePath);
    signal?.throwIfAborted();

    // Keeps the extension: DuckDB may infer the CSV compression from it
    const partialPath = path.join(
      path.dirname(filePath),
      `.${globalThis.crypto.randomUUID()}-${filename}`
    );

    try {
      const { sizeBytes, rowCount, queryTimeMs } = await this.#copyTo(
        partialPath,
        params
      );
      await rename(partialPath, filePath);
      const timeMs = elapsedMs(timeStart);
      this.#logger.info(
        "Exported query to {format} file '{path}' ({sizeBytes} bytes) in {timeMs}ms",
        {
          format: format.type,
          path: filePath,
          sizeBytes,
          rowCount,
          queryTimeMs,
          timeMs,
        }
      );
      const { contentType, contentEncoding } = getFormatInfo(format);
      return {
        path: filePath,
        filename,
        contentType,
        ...(contentEncoding === undefined ? {} : { contentEncoding }),
        sizeBytes,
        rowCount,
        timeMs,
      };
    } catch (error) {
      this.#logFailure(error, params, timeStart);
      throw await this.#withCleanup(error, partialPath);
    }
  };

  /**
   * Export a query directly to object storage: Azure Blob Storage (`az://`,
   * `abfss://`), S3 (`s3://`), Google Cloud Storage (`gs://`) or Cloudflare
   * R2 (`r2://`). DuckDB uploads the export itself: nothing is written
   * locally. An existing object is replaced, and its container or bucket
   * must exist.
   *
   * Credentials are not given here: DuckDB uses the secret whose scope
   * matches the url, see `DuckSecretsManager`.
   *
   * @throws {unknown} If the URL/format is invalid, DuckDB export or
   *   object-storage I/O fails, or the operation is aborted. The underlying
   *   error or abort reason is propagated. When it aborts as the upload ends,
   *   the object may already be written.
   *
   * @example
   * ```typescript
   * await new DuckSecretsManager(conn).create({
   *   name: "exports_azure",
   *   type: "azure",
   *   connectionString: process.env.AZURE_STORAGE_CONNECTION_STRING,
   *   scope: "az://exports/",
   * });
   *
   * const exported = await exporter.toObjectStorage({
   *   sql: sql`SELECT id, name FROM user`,
   *   format: { type: "parquet" },
   *   url: "az://exports/2026/users.parquet",
   * });
   *
   * console.log(exported.url, exported.rowCount, exported.timeMs);
   * ```
   */
  toObjectStorage = async (
    objectParams: ToObjectStorageParams
  ): Promise<ExportedObject> => {
    const timeStart = performance.now();
    const params = withTimeoutSignal(objectParams);
    const { format, signal, url } = params;
    validateFormat(format);
    const extension = getObjectStorageExtension(url);
    // Urls may carry credentials in their query string (ie: s3 url params)
    const loggedUrl = url.split("?", 1)[0] ?? url;
    signal?.throwIfAborted();

    try {
      await this.#ensureExtension(extension, params);
      const { rowCount, queryTimeMs } = await this.#copy(url, params);
      const timeMs = elapsedMs(timeStart);
      this.#logger.info(
        "Exported query to {format} object '{url}' ({rowCount} rows) in {timeMs}ms",
        { format: format.type, url: loggedUrl, rowCount, queryTimeMs, timeMs }
      );
      const { contentType, contentEncoding } = getFormatInfo(format);
      return {
        url,
        contentType,
        ...(contentEncoding === undefined ? {} : { contentEncoding }),
        rowCount,
        timeMs,
      };
    } catch (error) {
      this.#logFailure(error, params, timeStart);
      throw error;
    }
  };

  /**
   * Write the result of a query into a DuckDB table: in the current database, or
   * in an attached one. The columns have the types of the query.
   *
   * It runs in a transaction: a failed or aborted export writes nothing, and
   * keeps the previous table. In a transaction callback, it's part of this
   * transaction instead.
   *
   * @throws {unknown} If the mode is invalid, the export fails (ie: the table
   *   exists with the `create` mode) or the operation is aborted. The
   *   underlying error is propagated: a `QErrors.TransactionConflict` when
   *   another connection replaces the same table at the same time, retried when
   *   the datasource has a default `retry` for its transactions.
   *
   * @example
   * ```typescript
   * import { Table } from "@flowblade/sqlduck";
   *
   * const exported = await exporter.toTable({
   *   sql: sql`SELECT user_id, sum(amount) AS total FROM sales GROUP BY user_id`,
   *   table: new Table({ name: "totals" }),
   *   mode: "createOrReplace",
   * });
   *
   * console.log(exported.rowCount, exported.timeMs);
   * ```
   */
  toTable = async (tableParams: ToTableParams): Promise<ExportedTable> => {
    const timeStart = performance.now();
    const params = withTimeoutSignal(tableParams);
    const { table, mode = "create", signal } = params;
    assertTableMode(mode);
    signal?.throwIfAborted();

    try {
      const { rowCount, queryTimeMs } = await this.#export(
        params,
        async (query, exportSignal) =>
          await this.#writeTable(
            compileTableQueries(query, {
              table,
              mode,
              selectColumns: params.selectColumns,
            }),
            { ...getPriority(params), signal: exportSignal }
          )
      );
      const timeMs = elapsedMs(timeStart);
      this.#logger.info(
        "Exported query to table '{table}' ({rowCount} rows) in {timeMs}ms",
        { table: table.getFullName(), mode, rowCount, queryTimeMs, timeMs }
      );
      return { table, rowCount, timeMs };
    } catch (error) {
      this.#logFailure(error, params, timeStart);
      throw error;
    }
  };

  /**
   * Export a query to a temporary file and return a web `Response` streaming
   * it as a download. The temporary file is removed when the body has been
   * fully read, is cancelled (ie: the client disconnects) or fails.
   *
   * The DuckDB connection is only used to write the file: it's free for other
   * queries once the response is returned, however slow the client is.
   *
   * As a safety net, a response left unread for `idleTimeoutMs` (60 seconds
   * by default) or not fully read within `maxStreamTimeMs` (30 minutes by
   * default) fails and its temporary file is removed as well. Change them per
   * call, or for all of them with the `defaultOptions` of the constructor. The tables of a `source`
   * are already dropped when the response is returned.
   *
   * The query runs before the response is returned: a failing query rejects
   * instead of producing a broken download.
   * Errors while reading the returned response body happen after this method
   * resolves and reject the body stream instead.
   *
   * @throws {unknown} If option validation, DuckDB export, temporary-file I/O
   *   or aborting the operation fails. The underlying error or abort reason is
   *   propagated.
   *
   * @example
   * ```typescript
   * // Web standard handlers: Hono, Next.js route handlers, Bun, Deno...
   * export const GET = async (request: Request): Promise<Response> =>
   *   await exporter.toResponse({
   *     sql: sql`SELECT id, name FROM user WHERE active = ${true}`,
   *     format: { type: "csv", header: true },
   *     filename: "users.csv",
   *     headers: { "Cache-Control": "no-store" },
   *     signal: request.signal,
   *   });
   * ```
   *
   * @example
   * ```typescript
   * // node:http, Express...
   * import { pipeline } from "node:stream/promises";
   *
   * app.get("/users.xlsx", async (req, res) => {
   *   const response = await exporter.toResponse({
   *     sql: sql`SELECT id, name FROM user`,
   *     format: { type: "excel", header: true, sheet: "Users" },
   *     filename: "users.xlsx",
   *   });
   *   res.writeHead(response.status, Object.fromEntries(response.headers));
   *   await pipeline(response.body!, res);
   * });
   * ```
   */
  toResponse = async (params: ToResponseParams): Promise<Response> => {
    const timeStart = performance.now();
    const { format, signal } = params;
    validateFormat(format);
    const directory = assertPath(
      "directory",
      params.directory ?? this.#responseDirectory ?? os.tmpdir()
    );
    const { extension, contentType, contentEncoding } = getFormatInfo(format);
    const filename = assertPath(
      "filename",
      params.filename ?? `export.${extension}`
    );
    const { idleTimeoutMs, maxStreamTimeMs } = resolveResponseTimeouts(
      params,
      this.#responseTimeouts
    );
    // The body is streamed with the signal alone, the timeout is for the query
    const queryParams = withTimeoutSignal(params);
    signal?.throwIfAborted();

    const temporaryDirectory = await mkdtemp(
      path.join(
        /*turbopackIgnore: true*/ path.resolve(directory),
        "flowblade-sqlduck-export-"
      )
    );
    // Web standard Crypto API (cryptographically secure, unguessable name)
    const temporaryPath = path.join(
      /*turbopackIgnore: true*/
      temporaryDirectory,
      `${globalThis.crypto.randomUUID()}.${extension}`
    );

    try {
      const { sizeBytes, queryTimeMs } = await this.#copyTo(
        temporaryPath,
        queryParams
      );

      const headers = new Headers(params.headers);
      headers.set(
        "Content-Type",
        contentEncoding === undefined
          ? contentType
          : compressedContentTypes[contentEncoding]
      );
      headers.set("Content-Length", String(sizeBytes));
      headers.set("Content-Disposition", createAttachmentDisposition(filename));

      const streamTimeStart = performance.now();
      const body = createTemporaryFileStream({
        filePath: temporaryPath,
        sizeBytes,
        idleTimeoutMs,
        maxStreamTimeMs,
        signal,
        onClose: async (outcome) => {
          await this.#removeResponseFile({
            temporaryDirectory,
            filename,
            outcome,
            streamTimeStart,
          });
        },
      });

      this.#logger.info(
        "Exported query to a {format} response ({sizeBytes} bytes) in {timeMs}ms",
        {
          format: format.type,
          filename,
          path: temporaryPath,
          sizeBytes,
          queryTimeMs,
          timeMs: elapsedMs(timeStart),
        }
      );
      return new Response(body, { headers });
    } catch (error) {
      this.#logFailure(error, queryParams, timeStart);
      throw await this.#withCleanup(error, temporaryDirectory);
    }
  };

  /**
   * Run the COPY statement writing the query to a local path.
   */
  readonly #copyTo = async (
    outputPath: string,
    params: ExportQueryParams
  ): Promise<{ sizeBytes: number; rowCount: number; queryTimeMs: number }> => {
    const copied = await this.#copy(outputPath, params);
    const { size } = await stat(outputPath);
    return { sizeBytes: size, ...copied };
  };

  /**
   * Run the COPY statement writing the query to a local path or a url.
   */
  readonly #copy = async (
    output: string,
    params: ExportQueryParams
  ): Promise<{ rowCount: number; queryTimeMs: number }> => {
    const { format, selectColumns } = params;
    if (format.type === "excel") {
      await this.#ensureExtension("excel", params);
    }
    return await this.#export(params, async (query, signal) => {
      const { data } = await this.#datasource.queryOrThrow<
        { Count?: unknown }[]
      >(compileCopyQuery(query, format, output, selectColumns), {
        ...exportQueryOptions,
        ...getPriority(params),
        signal,
      });
      signal?.throwIfAborted();
      return Number(data[0]?.Count ?? 0);
    });
  };

  /**
   * Run the first statement that writes the rows, and return their number. In a
   * transaction: otherwise, an export aborted as it ends could be reported as
   * aborted with its rows written.
   */
  readonly #writeTable = async (
    statements: ReturnType<typeof compileTableQueries>,
    options: Pick<ExportSourceParams, "priority"> & {
      signal: AbortSignal | undefined;
    }
  ): Promise<number> => {
    const { signal } = options;
    const write = async (
      datasource: Pick<DuckdbDatasource, "queryOrThrow">
    ): Promise<number> => {
      for (const statement of statements) {
        // oxlint-disable-next-line no-await-in-loop -- until one writes the rows
        const { data } = await datasource.queryOrThrow<{ Count?: unknown }[]>(
          statement,
          { ...exportQueryOptions, signal }
        );
        const [written] = data;
        if (written !== undefined) {
          return Number(written.Count);
        }
      }
      return 0;
    };
    // the transaction of the caller, which decides of its commit
    if (isInTransaction(this.#datasource)) {
      return await write(this.#datasource);
    }
    const { data } = await this.#datasource.transactionOrThrow(write, {
      name: exportQueryOptions.name,
      ...options,
    });
    return data;
  };

  /**
   * Open the source, give its query to `write`, then release it.
   */
  readonly #export = async (
    params: ExportSourceParams,
    write: WriteQuery
  ): Promise<{ rowCount: number; queryTimeMs: number }> => {
    const { signal, source } = params;
    if (source === undefined || isExportableQuery(source)) {
      return await this.#exportSource(params, write);
    }
    // loaded into a table, then exported on the same connection
    return await this.#datasource.withConnection(
      async () => await this.#exportSource(params, write),
      { ...getPriority(params), ...(signal === undefined ? {} : { signal }) }
    );
  };

  readonly #exportSource = async (
    params: ExportSourceParams,
    write: WriteQuery
  ): Promise<{ rowCount: number; queryTimeMs: number }> => {
    const { mapQuery, signal } = params;
    const source = await this.#openSource(params);
    const { runInContext = callNow } = source;
    let exportSignal = signal;
    if (source.signal !== undefined) {
      exportSignal =
        signal === undefined
          ? source.signal
          : AbortSignal.any([signal, source.signal]);
    }
    try {
      exportSignal?.throwIfAborted();
      const queryTimeStart = performance.now();
      const rowCount = await runInContext(
        async () =>
          await write(
            mapQuery === undefined ? source.sql : mapQuery(source.sql),
            exportSignal
          )
      );
      return { rowCount, queryTimeMs: elapsedMs(queryTimeStart) };
    } finally {
      await source.release();
    }
  };

  /**
   * Return the DuckDB query to export: the given one, or a SELECT of the
   * temporary table a Kysely source is materialized into. `release` drops
   * that table.
   *
   * @throws {Error} when the materialization target is invalid
   * @throws {Error} when the Kysely source can't be materialized (original error as `cause`)
   */
  readonly #openSource = async (
    params: ExportSourceParams
  ): ReturnType<ExportableQueryHandle["open"]> => {
    if (params.source === undefined) {
      return { sql: params.sql, release: () => Promise.resolve() };
    }
    if (isExportableQuery(params.source)) {
      return await params.source[EXPORTABLE_QUERY].open({
        signal: params.signal,
        timeout: params.timeout,
        priority: params.priority,
      });
    }
    const { source, materialization, signal } = params;
    const invalidTarget = getInvalidMaterializationTarget(
      materialization ?? {}
    );
    if (invalidTarget !== null) {
      throw new Error(invalidTarget);
    }
    const materializedTable = createMaterializedTable(materialization ?? {});
    const tableName = materializedTable.getFullName();
    const release = async (): Promise<void> => {
      const drop = (async () => {
        await dropTableQuietly(this.#datasource, materializedTable, {
          logger: this.#logger,
        });
      })();
      if (!(await waitForDrop(drop, signal))) {
        this.#logger.warn(
          "The temporary table '{table}' of an aborted export isn't dropped yet, it's done when the connection is free",
          { table: tableName }
        );
      }
    };
    try {
      const loaded = await loadKyselyQueryIntoTable({
        dsDuck: this.#datasource,
        table: source,
        materializedTable,
        signal,
        strategy: materialization?.strategy,
      });
      this.#logger.debug(
        "Materialized kysely source into table '{table}' ({rowCount} rows) in {timeMs}ms",
        { table: tableName, rowCount: loaded.totalRows, timeMs: loaded.timeMs }
      );
    } catch (error) {
      // The table may have been partially created
      await release();
      throw new Error(
        `Can't materialize kysely source into table ${tableName} - ${getErrorMessage(error)}`,
        { cause: error }
      );
    }
    // The name is generated (validated identifier)
    return { sql: sqlTag`SELECT * FROM ${sqlTag.raw(tableName)}`, release };
  };

  /**
   * DuckDB does not autoload the extension of a COPY format or of a target
   * url. Both statements are no-ops once the extension is installed and
   * loaded.
   */
  readonly #ensureExtension = async (
    extension: "excel" | "azure" | "httpfs",
    { signal, ...params }: ExportQueryParams
  ): Promise<void> => {
    if (this.#ensuredExtensions.has(extension)) {
      return;
    }
    const timeStart = performance.now();
    for (const text of [`INSTALL ${extension}`, `LOAD ${extension}`]) {
      await this.#datasource.queryOrThrow(
        { text, values: [] },
        // may download it: only bounded by the signal
        {
          name: "sqlduck.export.extension",
          signal,
          timeout: Infinity,
          ...getPriority(params),
        }
      );
    }
    this.#ensuredExtensions.add(extension);
    this.#logger.debug("Loaded DuckDB {extension} extension in {timeMs}ms", {
      extension,
      timeMs: elapsedMs(timeStart),
    });
  };

  readonly #logFailure = (
    error: unknown,
    params: ExportQueryParams | ToTableParams,
    timeStart: number
  ): void => {
    const target =
      "table" in params
        ? { table: params.table.getFullName() }
        : { format: params.format.type };
    const label = "table" in params ? "table '{table}'" : "{format}";
    // The datasource wraps the abort reason (QAbortedError)
    if (params.signal?.aborted === true) {
      this.#logger.warning(
        `Aborted export of query to ${label} after {timeMs}ms`,
        { ...target, timeMs: elapsedMs(timeStart) }
      );
      return;
    }
    // Only the query text is logged: parameter values may be sensitive
    this.#logger.error(
      `Failed to export query to ${label} after {timeMs}ms - {errorMessage}`,
      {
        ...target,
        sql: getQueryText(params),
        timeMs: elapsedMs(timeStart),
        errorMessage: getErrorMessage(error),
      }
    );
  };

  /**
   * Remove what a failed export left behind and return the error to throw:
   * the export error, which stays the cause when the cleanup fails as well.
   */
  readonly #withCleanup = async (
    error: unknown,
    target: string
  ): Promise<unknown> => {
    const cleanupFailure = await removePath(target);
    if (cleanupFailure === null) {
      return error;
    }
    this.#logger.error(
      "Failed to remove export path '{path}' - {errorMessage}",
      { path: target, errorMessage: cleanupFailure }
    );
    return new Error(
      `Export failed and '${target}' could not be removed: ${cleanupFailure}`,
      { cause: error }
    );
  };

  readonly #removeResponseFile = async (params: {
    temporaryDirectory: string;
    filename: string;
    outcome: TemporaryFileStreamOutcome;
    streamTimeStart: number;
  }): Promise<void> => {
    const { temporaryDirectory, filename, outcome, streamTimeStart } = params;
    const cleanupFailure = await removePath(temporaryDirectory);
    if (cleanupFailure !== null) {
      this.#logger.error(
        "Failed to remove export path '{path}' - {errorMessage}",
        { path: temporaryDirectory, errorMessage: cleanupFailure }
      );
    }
    this.#logger[responseOutcomeLogLevels[outcome]](
      "Closed response '{filename}' ({outcome}) after {streamTimeMs}ms",
      {
        filename,
        outcome,
        path: temporaryDirectory,
        streamTimeMs: elapsedMs(streamTimeStart),
      }
    );
  };
}

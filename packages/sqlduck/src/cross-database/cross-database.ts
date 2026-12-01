import type { AsyncQResult } from "@flowblade/core";
import { QErrors, QMeta } from "@flowblade/core";
import { createQResultError } from "@flowblade/core/datasource";
import type { DuckdbDatasource } from "@flowblade/source-duckdb";
import { sql as sqlTag } from "@flowblade/sql-tag";
import type { Logger } from "@logtape/logtape";
import { customAlphabet } from "nanoid/non-secure";

import { QueryExporter } from "../export/query-exporter.ts";
import type {
  ExportedFile,
  ExportedObject,
  ToFileParams,
  ToObjectStorageParams,
  ToResponseParams,
} from "../export/types.ts";
import {
  dropTableQuietly,
  getInvalidMaterializationTarget,
} from "../integrations/kysely/materialize-kysely-query.ts";
import {
  createMaterializationSpan,
  toDuckdbDatasource,
} from "../integrations/kysely/with-materialized-kysely-query.ts";
import { DuckTableLoader } from "../loader/duck-table-loader.ts";
import { ChunkAppenderStrategy } from "../loader/strategies/chunk-appender/chunk-appender-strategy.ts";
import type { LoadResult, LoadStrategy } from "../loader/types.ts";
import { assertPositiveInteger } from "../loader/utils/assert-positive-integer.ts";
import { sqlduckDefaultLogtapeLogger } from "../logger/sqlduck-default-logtape-logger.ts";
import { DuckDatabaseManager } from "../manager/database/duck-database-manager.ts";
import type { Table } from "../objects/table.ts";
import { createRandomTable } from "../table/create-random-table.ts";
import { getErrorMessage } from "../utils/get-error-message.ts";
import { isDuckdbValidIdentifier } from "../validation/core/is-duckdb-valid-identifier.ts";
import type { TableSchemaZod } from "../validation/zod/table-schema-zod.ts";
import type {
  CrossDatabaseContext,
  CrossDatabaseExportParams,
  CrossDatabaseParams,
  CrossDatabaseQueryParams,
  CrossDatabaseSource,
  CrossDatabaseStreamParams,
  CrossDatabaseSources,
  CrossDatabaseStorage,
  CrossDatabaseToFileParams,
  CrossDatabaseToObjectStorageParams,
  CrossDatabaseToResponseParams,
} from "./types.ts";

type Target = { database?: string; schema?: string };

type Item = { alias: string; source: CrossDatabaseSource; table: Table };

type Materialized<TSources extends CrossDatabaseSources> = {
  context: CrossDatabaseContext<TSources>;
  loads: { alias: string; table: Table; result: LoadResult }[];
  release: () => Promise<void>;
};

const randomSuffix = customAlphabet("abcdefghijklmnopqrstuvwxyz", 8);

/**
 * Materialize queries of several databases in DuckDB (in memory or in a file),
 * to query them together with a single DuckDB query.
 *
 * Sources are streamed from their own datasource into temporary tables, named
 * after their alias. The tables are dropped once the query is done.
 *
 * @example
 * ```typescript
 * const dsPg = new KyselyDatasource<PgDB>({ connection: pgKysely });
 * const dsMssql = new KyselyDatasource<MssqlDB>({ connection: mssqlKysely });
 *
 * const cross = new CrossDatabase({
 *   duckdb: dsDuck,
 *   storage: { file: "/data/scratch.duckdb" },
 * });
 *
 * const result = await cross.query({
 *   sources: {
 *     users: kyselySource(dsPg, {
 *       query: (qb) => qb.selectFrom("user").select(["id", "name"]),
 *       schema: z.strictObject({ id: z.int32(), name: z.string() }),
 *     }),
 *     orders: kyselySource(dsMssql, {
 *       query: (qb) => qb.selectFrom("order").select(["user_id", "total"]),
 *       schema: z.strictObject({ user_id: z.int32(), total: z.number() }),
 *     }),
 *   },
 *   query: ({ dsDuck, ref }) =>
 *     dsDuck.query(sql`
 *       SELECT u.name, sum(o.total) AS total
 *       FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
 *       GROUP BY 1`),
 * });
 * ```
 */
export class CrossDatabase {
  readonly #dsDuck: DuckdbDatasource;
  readonly #storage: CrossDatabaseStorage;
  readonly #strategy: LoadStrategy;
  readonly #concurrency: number;
  readonly #logger: Logger;
  #target: Promise<Target> | undefined;
  #attachedAlias: string | undefined;

  constructor(params: CrossDatabaseParams) {
    const { duckdb, storage = "memory", strategy, concurrency = 1 } = params;
    assertPositiveInteger(concurrency, "concurrency");
    if (storage !== "memory" && "database" in storage) {
      const invalid = getInvalidMaterializationTarget(storage);
      if (invalid !== null) {
        throw new Error(invalid);
      }
    }
    this.#dsDuck = toDuckdbDatasource(duckdb);
    this.#storage = storage;
    this.#strategy = strategy ?? new ChunkAppenderStrategy();
    this.#concurrency = concurrency;
    this.#logger = params.logger ?? sqlduckDefaultLogtapeLogger;
  }

  /**
   * Materialize the sources, run `query` in DuckDB on the materialized tables,
   * then drop the tables (best effort), whatever the outcome.
   *
   * It never throws: a failed source or query is returned as a `QResult` error
   * (code "QUERY_FAILED", or "ABORTED" with the abort reason as `cause` when
   * aborted with `signal`).
   * The meta of the result has a `materialization` span per source.
   */
  query = async <
    TSources extends CrossDatabaseSources,
    TData extends unknown[] = unknown[],
  >(
    params: CrossDatabaseQueryParams<TSources, TData>
  ): AsyncQResult<TData> => {
    const { sources, query, signal } = params;
    let materialized: Materialized<TSources>;
    try {
      materialized = await this.#materialize(sources, signal);
    } catch (error) {
      const aborted = signal?.aborted === true;
      // the abort reason, like the datasources do
      const cause: unknown = aborted ? signal.reason : error;
      return createQResultError(
        {
          message: getErrorMessage(error),
          code: aborted ? "ABORTED" : "QUERY_FAILED",
          cause,
        },
        new QMeta({})
      );
    }
    try {
      const result = await query(materialized.context);
      if (!result.error) {
        // prepend in reverse to keep the order of the sources
        for (const {
          table,
          result: loaded,
        } of materialized.loads.toReversed()) {
          result.meta.prependSpan(
            createMaterializationSpan({
              ddl: loaded.createTableDDL ?? "",
              timeMs: loaded.timeMs,
              affectedRows: loaded.totalRows,
              tableName: table.getFullName(),
            })
          );
        }
      }
      return result;
    } finally {
      await materialized.release();
    }
  };

  /**
   * Same as `query()`, but streams the rows of the DuckDB query instead of
   * returning them all: the sources are materialized when the iteration
   * starts, and the tables are dropped (best effort) once the iteration ends,
   * whatever the outcome (completion, `break` or error).
   *
   * Like the datasources `stream()`, it throws when iterated: a
   * `QErrors.QueryFailed` when a source can't be materialized, a
   * `QErrors.Aborted` when aborted with `signal`, or what `query` throws.
   *
   * The DuckDB connection is busy until the iteration ends: don't run another
   * query on it in the loop.
   *
   * @yields Each row of the DuckDB query.
   * @throws QErrors.QueryFailed, QErrors.Aborted
   *
   * @example
   * ```typescript
   * for await (const row of cross.stream({
   *   sources: { users, orders },
   *   query: ({ dsDuck, ref, signal }) =>
   *     dsDuck.stream(sql`SELECT * FROM ${ref.users}`, { signal }),
   * })) {
   *   console.log(row);
   * }
   * ```
   */
  async *stream<TSources extends CrossDatabaseSources, TRow = unknown>(
    params: CrossDatabaseStreamParams<TSources, TRow>
  ): AsyncIterableIterator<TRow> {
    const { sources, query, signal } = params;
    const materialized = await this.#materializeOrThrow(sources, signal);
    try {
      yield* query(materialized.context);
    } finally {
      await materialized.release();
    }
  }

  /**
   * Materialize the sources, export the DuckDB query `sql` to a file with the
   * `QueryExporter` (CSV, Parquet or Excel), then drop the tables whatever
   * the outcome. The rows of the export never go through JavaScript.
   *
   * Like the `QueryExporter`, it throws: `QErrors.QueryFailed` when a source
   * can't be materialized, `QErrors.Aborted` when aborted with `signal`.
   *
   * @example
   * ```typescript
   * const exported = await cross.toFile({
   *   sources: { users, orders },
   *   sql: ({ ref }) => sql`
   *     SELECT u.name, sum(o.total) AS total
   *     FROM ${ref.users} u JOIN ${ref.orders} o ON o.user_id = u.id
   *     GROUP BY 1`,
   *   format: { type: "parquet" },
   *   file: "/data/exports/totals.parquet",
   * });
   * ```
   */
  toFile = async <TSources extends CrossDatabaseSources>(
    params: CrossDatabaseToFileParams<TSources>
  ): Promise<ExportedFile> =>
    await this.#export<TSources, ToFileParams, ExportedFile>(
      params,
      (exporter, exportParams) => exporter.toFile(exportParams)
    );

  /**
   * Same as `toFile()`, to an object storage (Azure, S3, GCS, R2).
   */
  toObjectStorage = async <TSources extends CrossDatabaseSources>(
    params: CrossDatabaseToObjectStorageParams<TSources>
  ): Promise<ExportedObject> =>
    await this.#export<TSources, ToObjectStorageParams, ExportedObject>(
      params,
      (exporter, exportParams) => exporter.toObjectStorage(exportParams)
    );

  /**
   * Same as `toFile()`, as a download `Response`. The tables are dropped
   * before the response is returned: the export is done by then.
   */
  toResponse = async <TSources extends CrossDatabaseSources>(
    params: CrossDatabaseToResponseParams<TSources>
  ): Promise<Response> =>
    await this.#export<TSources, ToResponseParams, Response>(
      params,
      (exporter, exportParams) => exporter.toResponse(exportParams)
    );

  /**
   * Detach the database file attached by the `CrossDatabase`
   * (`storage: { file }`), the file itself is kept. No-op otherwise.
   */
  close = async (): Promise<void> => {
    const alias = this.#attachedAlias;
    this.#attachedAlias = undefined;
    this.#target = undefined;
    if (alias !== undefined) {
      await new DuckDatabaseManager(this.#dsDuck.getConnection(), {
        logger: this.#logger,
      }).detach(alias);
    }
  };

  readonly #export = async <
    TSources extends CrossDatabaseSources,
    TExportParams,
    TResult,
  >(
    params: CrossDatabaseExportParams<TSources, TExportParams>,
    run: (
      exporter: QueryExporter,
      exportParams: TExportParams
    ) => Promise<TResult>
  ): Promise<TResult> => {
    const { sources, sql, ...rest } = params;
    const { signal } = rest as { signal?: AbortSignal };
    const materialized = await this.#materializeOrThrow(sources, signal);
    try {
      const exporter = new QueryExporter({
        datasource: this.#dsDuck,
        logger: this.#logger,
      });
      return await run(exporter, {
        ...rest,
        sql: sql(materialized.context),
      } as unknown as TExportParams);
    } finally {
      await materialized.release();
    }
  };

  /**
   * Materialize the sources, throwing the errors of the datasources
   * (`QErrors.QueryFailed`, or `QErrors.Aborted` when aborted with `signal`).
   */
  readonly #materializeOrThrow = async <TSources extends CrossDatabaseSources>(
    sources: TSources,
    signal: AbortSignal | undefined
  ): Promise<Materialized<TSources>> => {
    try {
      return await this.#materialize(sources, signal);
    } catch (error) {
      if (signal?.aborted === true) {
        throw new QErrors.Aborted(getErrorMessage(error), {
          cause: signal.reason,
        });
      }
      throw new QErrors.QueryFailed(getErrorMessage(error), { cause: error });
    }
  };

  readonly #resolveTarget = async (): Promise<Target> => {
    const storage = this.#storage;
    if (storage === "memory") {
      return {};
    }
    if ("database" in storage) {
      return {
        database: storage.database,
        ...(storage.schema === undefined ? {} : { schema: storage.schema }),
      };
    }
    this.#target ??= this.#attachFile(storage.file);
    try {
      return await this.#target;
    } catch (error) {
      this.#target = undefined;
      throw error;
    }
  };

  readonly #attachFile = async (file: string): Promise<Target> => {
    const alias = `crossdb_${randomSuffix()}`;
    await new DuckDatabaseManager(this.#dsDuck.getConnection(), {
      logger: this.#logger,
    }).attachIfNotExists({ type: "filesystem", path: file, alias });
    this.#attachedAlias = alias;
    return { database: alias };
  };

  readonly #materialize = async <TSources extends CrossDatabaseSources>(
    sources: TSources,
    signal: AbortSignal | undefined
  ): Promise<Materialized<TSources>> => {
    const entries = Object.entries(sources);
    if (entries.length === 0) {
      throw new Error("At least one source is required");
    }
    for (const [alias] of entries) {
      if (!isDuckdbValidIdentifier(alias)) {
        throw new Error(
          `Invalid source alias '${alias}', only alphanumeric characters and underscores are allowed`
        );
      }
    }
    const target = await this.#resolveTarget();
    // the names are generated from validated aliases
    const items: Item[] = entries.map(([alias, source]) => {
      return {
        alias,
        source,
        table: createRandomTable({ prefix: `_mat_${alias}`, ...target }),
      };
    });
    const release = async (): Promise<void> => {
      await Promise.all(
        items.map(({ table }) => dropTableQuietly(this.#dsDuck, table))
      );
    };

    const { results, failure } = await this.#loadAll(items, signal);
    if (failure !== undefined) {
      await release();
      throw new Error(
        `Can't materialize source '${failure.alias}' into table ${failure.table} - ${getErrorMessage(failure.cause)}`,
        { cause: failure.cause }
      );
    }

    const context = {
      dsDuck: this.#dsDuck,
      tables: Object.fromEntries(items.map((i) => [i.alias, i.table])),
      ref: Object.fromEntries(
        // the name is generated (validated identifiers)
        items.map((i) => [i.alias, sqlTag.raw(i.table.getFullName())])
      ),
      ...(signal === undefined ? {} : { signal }),
    } as CrossDatabaseContext<TSources>;
    return {
      context,
      loads: items.flatMap(({ alias, table }, index) => {
        const result = results[index];
        return result === undefined ? [] : [{ alias, table, result }];
      }),
      release,
    };
  };

  /**
   * Load the sources, `concurrency` at a time. The first failure aborts the
   * loads in progress and the ones not started.
   */
  readonly #loadAll = async (
    items: Item[],
    signal: AbortSignal | undefined
  ): Promise<{
    results: (LoadResult | undefined)[];
    failure?: { alias: string; table: string; cause: unknown };
  }> => {
    const controller = new AbortController();
    const loadSignal =
      signal === undefined
        ? controller.signal
        : AbortSignal.any([signal, controller.signal]);
    const results: (LoadResult | undefined)[] = [];
    let failure: { alias: string; table: string; cause: unknown } | undefined;
    let next = 0;

    const worker = async (): Promise<void> => {
      while (failure === undefined && next < items.length) {
        const index = next++;
        const item = items[index];
        if (item === undefined) {
          return;
        }
        try {
          results[index] = await this.#loadSource(item, loadSignal);
        } catch (error) {
          if (failure === undefined) {
            failure = {
              alias: item.alias,
              table: item.table.getFullName(),
              cause: error,
            };
            controller.abort(error);
          }
        }
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(this.#concurrency, items.length) },
        async () => await worker()
      )
    );
    return failure === undefined ? { results } : { results, failure };
  };

  readonly #loadSource = async (
    { alias, source: { datasource, source }, table }: Item,
    signal: AbortSignal
  ): Promise<LoadResult> => {
    const strategy = this.#strategy;
    const result = await new DuckTableLoader({
      conn: this.#dsDuck.getConnection(),
      strategy,
      logger: this.#logger,
    }).load({
      table,
      schema: source.getSchema() as TableSchemaZod,
      rows: datasource.stream(source.getQuery(), {
        chunkSize: strategy.chunkSize,
        signal,
      }),
      mode: "create",
      checkpoint: { onComplete: table.databaseName !== undefined },
      signal,
    });
    this.#logger.debug(
      "Materialized source '{alias}' into table '{table}' ({rowCount} rows) in {timeMs}ms",
      {
        alias,
        table: table.getFullName(),
        rowCount: result.totalRows,
        timeMs: result.timeMs,
      }
    );
    return result;
  };
}

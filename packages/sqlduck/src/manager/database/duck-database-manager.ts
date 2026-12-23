import { DuckDBInstanceCache } from "@duckdb/node-api";
import type { DuckDBConnection } from "@duckdb/node-api";
import type { Logger } from "@logtape/logtape";
import type * as z from "zod";

import { FileSystemUtils } from "../../filesystem/file-system-utils.ts";
import { sqlduckDefaultLogtapeLogger } from "../../logger/sqlduck-default-logtape-logger.ts";
import { Database } from "../../objects/database.ts";
import { getErrorMessage } from "../../utils/get-error-message.ts";
import { quoteIdentifier, quoteValue } from "../../utils/quote-value.ts";
import type { DuckConnectionParams } from "../../validation/core/types.ts";
import { duckConnectionParamsZodSchema } from "../../validation/zod/duck-connection-params-zod-schema.ts";
import {
  assertValidAliasName,
  duckValidatorsZod,
} from "../../validation/zod/index.ts";
import type { duckDatabaseManagerZodSchemas } from "../../validation/zod/manager/duck-database-manager-zod-schemas.ts";
import { ManagerQueryExecutor } from "../core/manager-query-executor.ts";
import { DuckDatabaseAttachCommand } from "./commands/duck-database-attach-command.ts";
import { getAlreadyAttachedDatabaseFromError } from "./utils/get-already-attached-database-from-error.ts";
import { isCheckpointRefused } from "./utils/is-checkpoint-refused.ts";

export type GetDatabaseInfo = z.infer<
  typeof duckDatabaseManagerZodSchemas.getDatabases
>;

type AttachOptions =
  | {
      behaviour: "OR REPLACE";
      /**
       * Since duckdb 1.5.4, the ATTACH OR REPLACE fails if the database is already attached.
       * If this option is set to true, when an attachOrReplace fails with the already attached
       * message, the database will be detached first with regular detach command an re-tried
       *
       * This option might be deprecated in the future as duckdb will fix the issue upstream
       *
       * @default false
       */
      runDetachIfAttachOrReplaceFailWithAlreadyAttached?: boolean;
    }
  | {
      behaviour: "IF NOT EXISTS";
    };

export class DuckDatabaseManager {
  readonly #conn: DuckDBConnection;
  readonly #logger: Logger;
  #fs: FileSystemUtils | undefined;
  readonly #executor: ManagerQueryExecutor;
  readonly className = "DuckDatabaseManager";

  constructor(conn: DuckDBConnection, params?: { logger?: Logger }) {
    this.#conn = conn;
    this.#logger =
      params?.logger ??
      sqlduckDefaultLogtapeLogger.with({
        source: this.className,
      });
    this.#executor = new ManagerQueryExecutor(this.#conn, this.className, {
      logger: this.#logger,
    });
  }

  /**
   * Attach a database to the current connection
   *
   * @throws {ZodError} when `dbParams` isn't a valid connection params
   * @throws {Error} when the attach fails, ie: the file is already attached (unless `runDetachIfAttachOrReplaceFailWithAlreadyAttached` recovers from it)
   *
   * @example
   * ```typescript
   * const dbManager = new DuckDatabaseManager(conn);
   * const database = await dbManager.attach({
   *   type: 'memory', // can be 'filesystem'...
   *   alias: 'mydb',
   *   options: { compress: true },
   * });
   *
   * console.log(database.alias); // 'mydb'
   * ```
   */
  attach = async (dbParams: DuckConnectionParams, options?: AttachOptions) => {
    const params = duckConnectionParamsZodSchema.parse(dbParams);
    const rawSql = new DuckDatabaseAttachCommand(params, {
      behaviour: options?.behaviour,
    }).getRawSql();
    const restoreCurrentDb = await this.getCurrentDatabase();
    const tempDbNameHack = "temp_run_detach_if_attached_hack_db";
    let isTempDbNameHackCreated = false;
    try {
      await this.#executor.getRowObjectsJS(
        [
          `attach(${params.alias}`,
          options === undefined ? null : JSON.stringify(options),
        ]
          .filter(Boolean)
          .join(",") + ")",
        rawSql
      );
    } catch (error) {
      // the attach or replace of a file database complains
      // Resource In Use Error: Unique file handle conflict: Cannot attach "duckdb_second_attached_file" - the database file "/home/sebastien/github/flowblade/packages/sqlduck/tests/tmp/duckdb_test_reattachable_file.db" is already attached by database "duckdb_first_attached_file"
      if (
        options?.behaviour === "OR REPLACE" &&
        options?.runDetachIfAttachOrReplaceFailWithAlreadyAttached === true
      ) {
        const alreadyAttached = getAlreadyAttachedDatabaseFromError(error);
        if (alreadyAttached.isAlreadyAttached === true) {
          if (alreadyAttached.dbAlias === restoreCurrentDb) {
            await this.attachIfNotExists({
              type: "memory",
              alias: tempDbNameHack,
            });
            await this.use(tempDbNameHack);
            isTempDbNameHackCreated = true;
          }
          await this.detachOrIgnore(alreadyAttached.dbAlias);
          await this.attach(dbParams);
        } else {
          throw error;
        }
      } else {
        throw error;
      }
    } finally {
      if (restoreCurrentDb !== null && isTempDbNameHackCreated) {
        await this.use(restoreCurrentDb);
        await this.detachOrIgnore(tempDbNameHack);
      }
    }
    return new Database({ alias: params.alias });
  };

  /**
   * Attach or replace a database to the current connection
   *
   * @example
   * ```typescript
   * const dbManager = new DuckDatabaseManager(conn);
   * const database = await dbManager.attachOrReplace({
   *   type: 'memory', // can be 'filesystem'...
   *   alias: 'mydb',
   *   options: { compress: true },
   * }, {
   *   // as tested on duckdb 1.5.5, the attach or replace might not work
   *   // and complain about already attached database. Set this to true
   *   // to implement a detach / attach if the attachOrReplace fails
   *   runDetachIfAttachOrReplaceFailWithAlreadyAttached: true,
   * });
   *
   * console.log(database.alias); // 'mydb'
   * ```
   */
  attachOrReplace = async (
    dbParams: DuckConnectionParams,
    options?: {
      /**
       * Since duckdb 1.5.4, the ATTACH OR REPLACE fails if the database is already attached.
       * If this option is set to true, when an attachOrReplace fails with the already attached
       * message, the database will be detached first with regular detach command an re-tried
       *
       * This option might be deprecated in the future as duckdb will fix the issue upstream
       *
       * @default false
       */
      runDetachIfAttachOrReplaceFailWithAlreadyAttached?: boolean;
    }
  ) =>
    await this.attach(dbParams, {
      behaviour: "OR REPLACE",
      runDetachIfAttachOrReplaceFailWithAlreadyAttached:
        options?.runDetachIfAttachOrReplaceFailWithAlreadyAttached,
    });

  attachIfNotExists = async (dbParams: DuckConnectionParams) =>
    await this.attach(dbParams, {
      behaviour: "IF NOT EXISTS",
    });

  /**
   * Check whether a specific database name / alias is currently attached
   */
  isAttached = async (dbAlias: string) => {
    assertValidAliasName(dbAlias);
    const rows = await this.#executor.getRowObjectsJS<{
      is_attached: boolean;
    }>(
      `isAttached(${dbAlias})`,
      `SELECT EXISTS (SELECT 1 
                FROM duckdb_databases() 
                WHERE database_name = '${dbAlias}'
              ) AS is_attached;`
    );
    return rows[0]?.is_attached ?? false;
  };

  getDatabaseByName = async (
    dbName: string
  ): Promise<GetDatabaseInfo | null> => {
    assertValidAliasName(dbName);
    const result = await this.#executor.getRowObjectsJS<GetDatabaseInfo>(
      "getDatabaseByName",
      `select database_name,
                     database_oid,
                     path,
                     comment,
                     type,
                     readonly,
                     internal,
                     encrypted
              from duckdb_databases()
              where database_name = '${dbName}'`
    );
    const [first] = result;
    if (result.length === 1 && first !== undefined) {
      return first;
    }
    return null;
  };

  getDatabasesByPath = async (
    path: string
  ): Promise<GetDatabaseInfo | null> => {
    const result = await this.#executor.getRowObjectsJS<GetDatabaseInfo>(
      "getDatabaseByPath",
      `select database_name,
                     database_oid,
                     path,
                     comment,
                     type,
                     readonly,
                     internal,
                     encrypted
              from duckdb_databases()
              where path = ${quoteValue(path)}`
    );
    const [first] = result;
    if (result.length === 1 && first !== undefined) {
      return first;
    }
    return null;
  };

  /**
   * Return information about attached databases
   */
  getDatabases = async (params?: {
    includeInternal?: boolean;
  }): Promise<GetDatabaseInfo[]> => {
    const { includeInternal = false } = params ?? {};
    const internalFilter = includeInternal ? "1=1" : "internal = false";
    return await this.#executor.getRowObjectsJS<GetDatabaseInfo>(
      "getDatabases",
      `select database_name,
                     database_oid,
                     path,
                     comment,
                     type,
                     readonly,
                     internal,
                     encrypted
              from duckdb_databases()
              where ${internalFilter}`
    );
  };

  /**
   * Get the currently attached database names
   */
  showDatabases = async () =>
    await this.#executor.getRowObjectsJS("showDatabases()", `SHOW DATABASES`);

  /**
   * @throws Error if the database isn't attached
   */
  detach = async (dbAlias: string): Promise<boolean> => {
    assertValidAliasName(dbAlias);
    await this.#executor.getRowObjectsJS(
      `detach(${dbAlias})`,
      `DETACH ${dbAlias}`
    );
    return true;
  };

  /**
   * @todo DETACH IF EXISTS is not supported in DuckDB as of v1.5.3
   */
  detachOrIgnore = async (dbAlias: string): Promise<boolean> => {
    assertValidAliasName(dbAlias);
    try {
      await this.detach(dbAlias);
    } catch {
      return false;
    }
    return true;
  };

  /**
   * The statistics recomputed by the ANALYZE statement are only used for join order optimization.
   *
   * It is therefore recommended to recompute these statistics for improved join orders,
   * especially after performing large updates (inserts and/or deletes).
   *
   * @link https://duckdb.org/docs/stable/sql/statements/analyze
   */
  analyze = async (): Promise<boolean> => {
    await this.#executor.getRowObjectsJS("analyze()", "ANALYZE");
    return true;
  };

  /**
   * Checkpoint a database: write its WAL into the database file.
   *
   * The name is quoted, any attached database name works, including the
   * ones derived from a file name (ie: `my-data` for `my-data.db`).
   * @throws if the database is not attached, while another connection is writing, or once `options.signal` aborts
   */
  checkpoint = async (
    dbAlias: string,
    options?: {
      /** Stops the checkpoint, or the wait for the connection. */
      signal?: AbortSignal | undefined;
    }
  ): Promise<boolean> => {
    await this.#executor.getRowObjectsJS(
      `checkpoint(${dbAlias})`,
      `CHECKPOINT ${quoteIdentifier(dbAlias)}`,
      undefined,
      options?.signal,
      isCheckpointRefused
    );
    return true;
  };

  vacuum = async (): Promise<boolean> => {
    await this.#executor.getRowObjectsJS("vacuum()", "VACUUM");
    return true;
  };

  getCurrentDatabase = async (): Promise<string | null> => {
    const result = await this.#executor.getRowObjectsJS<{
      current_database: string | null;
    }>("getCurrentDatabase()", "SELECT current_database() as current_database");
    return result[0]?.current_database ?? null;
  };

  getCurrentSchema = async (): Promise<string | null> => {
    const result = await this.#executor.getRowObjectsJS<{
      current_schema: string | null;
    }>("getCurrentSchema()", "SELECT current_schema() as current_schema");
    return result?.[0]?.current_schema ?? null;
  };

  getCurrentCatalog = async (): Promise<string | null> => {
    const result = await this.#executor.getRowObjectsJS<{
      current_catalog: string | null;
    }>("getCurrentCatalog()", "SELECT current_catalog() as current_catalog");
    return result?.[0]?.current_catalog ?? null;
  };

  /**
   * Set the default database to use
   * @throws {ZodError} when the alias isn't a valid alias name
   * @throws {Error} when the database alias does not exist
   */
  use = async (dbAlias: string): Promise<true> => {
    const safeAlias = duckValidatorsZod.aliasName.parse(dbAlias);
    await this.#executor.getRowObjectsJS(
      `use(${safeAlias})`,
      `USE ${safeAlias}`
    );
    return true;
  };

  /**
   * Helper to create an initial database file.
   *
   * @throws {Error} when the directory can't be created or isn't writable
   * @throws {Error} when the database file can't be created, the underlying error is rethrown
   */
  createDatabaseFile = async (params: {
    path: string;
    createDirectory?: boolean;
  }): Promise<{ status: "exists" | "created" }> => {
    const startTime = Date.now();
    const { path, createDirectory = true } = params;

    const fs = this.#getFs();
    if (fs.isFile(path)) {
      return { status: "exists" };
    }

    if (createDirectory) {
      const { directory } = fs.parsePath(path);
      fs.createAndEnsureWritableDirectory("database file directory", directory);
    }

    const instanceCache = new DuckDBInstanceCache();
    try {
      const instance = await instanceCache.getOrCreateInstance(path);
      try {
        const conn = await instance.connect();
        conn.closeSync();
      } finally {
        // Release the database file (handle and lock) once created
        instance.closeSync();
      }
      const timeMs = Date.now() - startTime;
      this.#logger.info(
        "DuckDatabaseManager.createDatabaseFile('{path}') in {timeMs}ms",
        {
          timeMs,
          path,
        }
      );
    } catch (error) {
      this.#logger.error(
        "DuckDatabaseManager.createDatabaseFile('{path}') failed - {errorMessage}",
        {
          path,
          errorMessage: getErrorMessage(error),
        }
      );
      throw error;
    }
    return {
      status: "created",
    };
  };

  readonly #getFs = (): FileSystemUtils => {
    this.#fs ??= new FileSystemUtils({
      logger: this.#logger,
    });
    return this.#fs;
  };
}

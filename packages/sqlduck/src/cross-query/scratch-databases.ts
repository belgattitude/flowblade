import path from "node:path";

import type { DuckDBInstance } from "@duckdb/node-api";
import type { Logger } from "@logtape/logtape";
import { customAlphabet } from "nanoid/non-secure";

import { FileSystemUtils } from "../filesystem/file-system-utils.ts";
import { getErrorMessage } from "../utils/get-error-message.ts";
import { withNewConnection } from "../utils/with-new-connection.ts";
import { cleanScratchDirectory } from "./clean-scratch-directory.ts";
import {
  parseDuration,
  type CrossQueryDuration,
} from "./materialization-cache.ts";
import {
  createScratchFileName,
  deleteScratchFile,
  resolveScratchDirectory,
} from "./scratch-files.ts";

const randomSuffix = customAlphabet("abcdefghijklmnopqrstuvwxyz", 8);

type Scratch = {
  file: string;
  /** Set once DuckDB may have created files: they are deleted with it. */
  mayHaveFiles: boolean;
};

/** Up to 1.5 seconds in total, for a use that ends soon. */
const MAX_ATTEMPTS_ON_CLOSE = 6;

/**
 * Temporary DuckDB databases in a directory, one per materialized table: its
 * space goes back to the disk as soon as the table isn't needed, and the
 * loads don't wait for each other to write.
 *
 * A file is deleted as soon as it's attached. DuckDB still uses it, and the
 * system frees the space when it's detached, or when the process ends for any
 * reason: a crash leaves no data. During a checkpoint, it can leave a `.wal` of
 * about 90 bytes, without any row. When the filesystem refuses to delete a file
 * in use, it's deleted once detached: a crash before that leaves it.
 *
 * The files left by a crash are deleted before the first attach.
 */
export class ScratchDatabases {
  readonly #directory: string;
  readonly #cleanOlderThan: CrossQueryDuration | undefined;
  readonly #logger: Logger;
  readonly #databases = new Map<
    string,
    { scratch: Scratch; attaching: Promise<void> }
  >();
  /** Of the removed databases. */
  readonly #filesToDelete = new Set<string>();
  /** Removed databases that couldn't be detached. */
  readonly #namesToDetach = new Set<string>();
  /** Whether the first attach has started to delete what a crash left. */
  #isCleaned = false;

  /**
   * @throws {Error} when the directory is empty or blank, or `cleanOlderThan` is invalid
   */
  constructor(params: {
    directory: string;
    /** See `CleanScratchDirectoryOptions.olderThan`. */
    cleanOlderThan?: CrossQueryDuration;
    logger: Logger;
  }) {
    const { directory, cleanOlderThan, logger } = params;
    this.#directory = resolveScratchDirectory(directory);
    if (cleanOlderThan !== undefined) {
      parseDuration(cleanOlderThan, "storage cleanOlderThan");
    }
    this.#cleanOlderThan = cleanOlderThan;
    this.#logger = logger;
  }

  /** A name for `attach()`, valid in an SQL query. `key`: of the cached table. */
  createName = (key?: string): string =>
    ["crossquery", key, randomSuffix()].filter(Boolean).join("_");

  /**
   * Create the database and attach it to the instance.
   *
   * @throws {Error} when the directory isn't writable, or the file can't be attached
   */
  attach = async (
    name: string,
    instance: DuckDBInstance,
    key?: string
  ): Promise<void> => {
    const scratch: Scratch = {
      file: path.join(
        /*turbopackIgnore: true*/ this.#directory,
        createScratchFileName(key)
      ),
      mayHaveFiles: false,
    };
    const attaching = this.#attach(name, scratch, instance);
    this.#databases.set(name, { scratch, attaching });
    await attaching;
  };

  /**
   * Detach the database and delete its file, if it was attached. A failure is
   * logged, never thrown.
   *
   * @returns Whether nothing is left.
   */
  remove = async (
    name: string,
    instance: DuckDBInstance | undefined
  ): Promise<boolean> => {
    const database = this.#databases.get(name);
    if (database === undefined) {
      return true;
    }
    this.#databases.delete(name);
    const { scratch, attaching } = database;
    let isDetached = true;
    try {
      const isAttached = await attaching.then(() => true).catch(() => false);
      if (isAttached && instance !== undefined) {
        await this.#detach(name, instance);
      }
    } catch (error) {
      isDetached = false;
      this.#namesToDetach.add(name);
      this.#logger.warn(
        "cross-query: could not detach the scratch database '{name}' - {errorMessage}",
        { name, errorMessage: getErrorMessage(error) }
      );
    }
    // Also when it isn't detached (ie: the instance is closed), and when the
    // file was deleted once attached: a failed checkpoint (ie: the disk is full)
    // leaves a `.wal`
    if (scratch.mayHaveFiles) {
      this.#filesToDelete.add(scratch.file);
    }
    await this.#deleteFiles();
    return isDetached && !this.#filesToDelete.has(scratch.file);
  };

  /**
   * Once all the databases are removed, try again what failed: detach them, and
   * delete the files that were still in use, several times. A failure is logged,
   * never thrown.
   */
  close = async (instance: DuckDBInstance | undefined): Promise<void> => {
    if (instance !== undefined) {
      await Promise.all(
        [...this.#namesToDetach].map(async (name) => {
          try {
            await this.#detach(name, instance);
            this.#namesToDetach.delete(name);
          } catch (error) {
            // already a warning when removed, and expected on a closed instance
            this.#logger.debug(
              "cross-query: '{name}' still can't be detached - {errorMessage}",
              { name, errorMessage: getErrorMessage(error) }
            );
          }
        })
      );
    }
    await this.#deleteFiles(MAX_ATTEMPTS_ON_CLOSE);
    if (this.#filesToDelete.size > 0) {
      this.#logger.warn(
        "cross-query: could not delete {count} file(s) of the storage directory: {files}",
        {
          count: this.#filesToDelete.size,
          files: [...this.#filesToDelete].join(", "),
        }
      );
    }
  };

  /**
   * On its own connection: the one of the datasource can be in use. A query
   * still reading the database goes on until its end.
   */
  readonly #detach = async (
    name: string,
    instance: DuckDBInstance
  ): Promise<void> => {
    await withNewConnection(
      instance,
      async (conn) => await conn.run(`DETACH DATABASE IF EXISTS "${name}"`)
    );
  };

  /**
   * The ones in use are kept for the next time: when they can't be deleted while
   * attached, a transaction or a query that has read the database holds its file
   * until its end.
   */
  readonly #deleteFiles = async (maxAttempts?: number): Promise<void> => {
    await Promise.all(
      [...this.#filesToDelete].map(async (file) => {
        try {
          await deleteScratchFile(file, maxAttempts);
          this.#filesToDelete.delete(file);
        } catch (error) {
          this.#logger.debug(
            "cross-query: '{file}' can't be deleted yet - {errorMessage}",
            { file, errorMessage: getErrorMessage(error) }
          );
        }
      })
    );
  };

  /**
   * In the background: a load and `close()` don't wait for it, and never fail
   * with it.
   */
  readonly #clean = async (): Promise<void> => {
    try {
      const { deleted } = await cleanScratchDirectory(this.#directory, {
        olderThan: this.#cleanOlderThan,
        logger: this.#logger,
      });
      if (deleted.length > 0) {
        this.#logger.info(
          "cross-query: deleted {count} old file(s) of the storage directory '{directory}'",
          { count: deleted.length, directory: this.#directory }
        );
      }
    } catch (error) {
      this.#logger.debug(
        "cross-query: could not clean the storage directory '{directory}' - {errorMessage}",
        { directory: this.#directory, errorMessage: getErrorMessage(error) }
      );
    }
  };

  readonly #attach = async (
    name: string,
    scratch: Scratch,
    instance: DuckDBInstance
  ): Promise<void> => {
    const { file } = scratch;
    new FileSystemUtils({
      logger: this.#logger,
    }).createAndEnsureWritableDirectory("storage directory", this.#directory);
    if (!this.#isCleaned) {
      this.#isCleaned = true;
      void this.#clean();
    }
    scratch.mayHaveFiles = true;
    // Without WAL: there is nothing to recover. DuckDB still creates it for the
    // time of a checkpoint. READ_WRITE: also when the instance is read-only.
    await withNewConnection(
      instance,
      async (conn) =>
        await conn.run(
          `ATTACH '${file.replaceAll("'", "''")}' AS "${name}" (READ_WRITE, RECOVERY_MODE no_wal_writes)`
        )
    );
    try {
      // also possible on Windows, where DuckDB opens its files for it
      await deleteScratchFile(file);
    } catch (error) {
      // done again once detached
      this.#logger.debug(
        "cross-query: could not delete the attached file '{file}' - {errorMessage}",
        { file, errorMessage: getErrorMessage(error) }
      );
    }
  };
}

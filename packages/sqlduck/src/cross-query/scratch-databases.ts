import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";

import type { DuckDBInstance } from "@duckdb/node-api";
import type { Logger } from "@logtape/logtape";
import { customAlphabet } from "nanoid/non-secure";

import { FileSystemUtils } from "../filesystem/file-system-utils.ts";
import { getErrorMessage } from "../utils/get-error-message.ts";
import { withNewConnection } from "../utils/with-new-connection.ts";

const randomSuffix = customAlphabet("abcdefghijklmnopqrstuvwxyz", 8);

type Scratch = {
  file: string;
  /** Set once DuckDB may have created files: they are deleted with it. */
  mayHaveFiles: boolean;
};

const deleteFile = async (file: string): Promise<void> => {
  await Promise.all(
    [file, `${file}.wal`].map(async (name) => await rm(name, { force: true }))
  );
};

/**
 * ie: `crossquery_20261223T122309_<key>_<uuid>.duckdb`. Never used by another
 * process, even for the same query.
 */
const createFileName = (key: string | undefined): string => {
  const date = new Date()
    .toISOString()
    .replaceAll(/[-:]/g, "")
    .replace(/\..*$/, "");
  return `${["crossquery", date, key, randomUUID()].filter(Boolean).join("_")}.duckdb`;
};

/**
 * Temporary DuckDB databases in a directory, one per materialized table: its
 * space goes back to the disk as soon as the table isn't needed, and the
 * loads don't wait for each other to write.
 *
 * On Linux and macOS, a file is deleted as soon as it's attached. DuckDB still
 * uses it, and the system frees the space when it's detached, or when the
 * process ends for any reason: a crash leaves no data. During a checkpoint, it
 * can leave a `.wal` of about 90 bytes, without any row. When a file can't be
 * deleted while in use (always on Windows), it's deleted once detached: a crash
 * before that leaves it.
 */
export class ScratchDatabases {
  readonly #directory: string;
  readonly #logger: Logger;
  readonly #databases = new Map<
    string,
    { scratch: Scratch; attaching: Promise<void> }
  >();
  /** Of the removed databases. */
  readonly #filesToDelete = new Set<string>();
  /** Removed databases that couldn't be detached. */
  readonly #namesToDetach = new Set<string>();

  /**
   * @throws {Error} when the directory is empty or blank
   */
  constructor(params: { directory: string; logger: Logger }) {
    const { directory, logger } = params;
    if (typeof directory !== "string" || directory.trim() === "") {
      throw new Error("The storage directory must be a non empty string");
    }
    this.#directory = path.resolve(/*turbopackIgnore: true*/ directory);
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
        createFileName(key)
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
   * delete the files that were still in use. A failure is logged, never thrown.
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
    await this.#deleteFiles();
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
   * The ones in use are kept for the next time: without deletion while attached
   * (ie: on Windows), a transaction or a query that has read the database holds
   * its file until its end.
   */
  readonly #deleteFiles = async (): Promise<void> => {
    await Promise.all(
      [...this.#filesToDelete].map(async (file) => {
        try {
          await deleteFile(file);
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

  readonly #attach = async (
    name: string,
    scratch: Scratch,
    instance: DuckDBInstance
  ): Promise<void> => {
    const { file } = scratch;
    new FileSystemUtils({
      logger: this.#logger,
    }).createAndEnsureWritableDirectory("storage directory", this.#directory);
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
    if (process.platform === "win32") {
      return;
    }
    try {
      await deleteFile(file);
    } catch (error) {
      // done again once detached
      this.#logger.debug(
        "cross-query: could not delete the attached file '{file}' - {errorMessage}",
        { file, errorMessage: getErrorMessage(error) }
      );
    }
  };
}

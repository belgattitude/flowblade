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
  isFileDeleted: boolean;
};

const deleteFile = async (file: string): Promise<void> => {
  await Promise.all(
    [file, `${file}.wal`].map(async (name) => await rm(name, { force: true }))
  );
};

/** ie: `crossquery_20261223T122309_<uuid>.duckdb`, never used by another process. */
const createFileName = (): string => {
  const date = new Date()
    .toISOString()
    .replaceAll(/[-:]/g, "")
    .replace(/\..*$/, "");
  return `crossquery_${date}_${randomUUID()}.duckdb`;
};

/**
 * Temporary DuckDB databases in a directory, one per materialized table: its
 * space goes back to the disk as soon as the table isn't needed, and the
 * loads don't wait for each other to write.
 *
 * On Linux and macOS, a file is deleted as soon as it's attached. DuckDB still
 * uses it, and the system frees the space when it's detached, or when the
 * process ends for any reason: nothing is left after a crash. When it can't be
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

  /** A name for `attach()`, valid in an SQL query. */
  createName = (): string => `crossquery_${randomSuffix()}`;

  /**
   * Create the database and attach it to the instance.
   *
   * @throws {Error} when the directory isn't writable, or the file can't be attached
   */
  attach = async (name: string, instance: DuckDBInstance): Promise<void> => {
    const scratch: Scratch = {
      file: path.join(
        /*turbopackIgnore: true*/ this.#directory,
        createFileName()
      ),
      isFileDeleted: false,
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
    try {
      const isAttached = await attaching.then(() => true).catch(() => false);
      if (isAttached && instance !== undefined) {
        // On its own connection: the one of the datasource can be in use. A
        // query still reading the database goes on until its end.
        await withNewConnection(
          instance,
          async (conn) => await conn.run(`DETACH DATABASE IF EXISTS "${name}"`)
        );
      }
      if (!scratch.isFileDeleted) {
        await deleteFile(scratch.file);
      }
      return true;
    } catch (error) {
      this.#logger.warn(
        "cross-query: could not remove the scratch database '{file}' - {errorMessage}",
        { file: scratch.file, errorMessage: getErrorMessage(error) }
      );
      return false;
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
    // Without WAL: it would be another file, created again after the deletion,
    // and there is nothing to recover
    await withNewConnection(
      instance,
      async (conn) =>
        await conn.run(
          `ATTACH '${file.replaceAll("'", "''")}' AS "${name}" (RECOVERY_MODE no_wal_writes)`
        )
    );
    if (process.platform === "win32") {
      return;
    }
    try {
      await deleteFile(file);
      scratch.isFileDeleted = true;
    } catch (error) {
      // done again once detached
      this.#logger.debug(
        "cross-query: could not delete the attached file '{file}' - {errorMessage}",
        { file, errorMessage: getErrorMessage(error) }
      );
    }
  };
}

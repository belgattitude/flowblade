import fs from "node:fs/promises";
import path from "node:path";

import type { Logger } from "@logtape/logtape";

import { sqlduckDefaultLogtapeLogger } from "../logger/sqlduck-default-logtape-logger.ts";
import { getErrorMessage } from "../utils/get-error-message.ts";
import {
  parseDuration,
  type CrossQueryDuration,
} from "./materialization-cache.ts";
import {
  getErrorCode,
  isScratchFileName,
  resolveScratchDirectory,
} from "./scratch-files.ts";

/**
 * DuckDB can fail when something else deletes the `.wal` of its checkpoint. It
 * exists, without being written, as long as the checkpoint writes the table: less
 * than 40ms for 224 MB on a local SSD.
 */
const DEFAULT_OLDER_THAN: CrossQueryDuration = "1m";

export type CleanScratchDirectoryOptions = {
  /**
   * Only delete the files last written more than this time ago: a positive
   * number of milliseconds, or a duration like `"30s"` or `"1d"`.
   *
   * A file in use must not be deleted, the query of another process could fail.
   * The default is long enough on a local disk. On a network drive, set it longer
   * than your longest load.
   *
   * @default "1m"
   */
  olderThan?: CrossQueryDuration;
  logger?: Logger;
};

export type CleanScratchDirectoryResult = {
  /** Paths of the deleted files. */
  deleted: string[];
  /** Paths of the ones too recent, or that the system refuses to delete. */
  kept: string[];
};

/**
 * Delete the files that a crash left in the `storage: { directory }` of a
 * `CrossQuery`, also the ones of other processes. Any other file is ignored.
 *
 * A `CrossQuery` does it before its first load: only call it to clean a
 * directory that isn't used anymore, or to know what was left.
 *
 * @throws {Error} when the directory is blank or can't be read, or `olderThan` is invalid. A missing directory has nothing to clean.
 *
 * @example
 * ```typescript
 * import { cleanScratchDirectory } from "@flowblade/sqlduck/cross-query";
 *
 * const { deleted, kept } = await cleanScratchDirectory("/data/scratch", {
 *   olderThan: "1h",
 * });
 * ```
 */
export const cleanScratchDirectory = async (
  directory: string,
  options: CleanScratchDirectoryOptions = {}
): Promise<CleanScratchDirectoryResult> => {
  const { olderThan = DEFAULT_OLDER_THAN, logger } = options;
  const resolved = resolveScratchDirectory(directory);
  const minAgeMs = parseDuration(olderThan, "olderThan");
  const result: CleanScratchDirectoryResult = { deleted: [], kept: [] };
  let names: string[];
  try {
    names = await fs.readdir(resolved);
  } catch (error) {
    if (getErrorCode(error) === "ENOENT") {
      return result;
    }
    throw error;
  }
  await Promise.all(
    names.filter(isScratchFileName).map(async (name) => {
      const file = path.join(/*turbopackIgnore: true*/ resolved, name);
      try {
        const stats = await fs.lstat(file);
        if (!stats.isFile()) {
          return;
        }
        if (Date.now() - stats.mtimeMs < minAgeMs) {
          result.kept.push(file);
          return;
        }
        await fs.rm(file);
        result.deleted.push(file);
      } catch (error) {
        // deleted meanwhile by the process using it, or by another cleanup
        if (getErrorCode(error) === "ENOENT") {
          return;
        }
        result.kept.push(file);
        (logger ?? sqlduckDefaultLogtapeLogger).debug(
          "cross-query: could not delete the old file '{file}' - {errorMessage}",
          { file, errorMessage: getErrorMessage(error) }
        );
      }
    })
  );
  result.deleted.sort();
  result.kept.sort();
  return result;
};

import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/** The `.wal`: DuckDB creates it for the time of a checkpoint. */
const scratchFileName =
  /^crossquery_\d{8}T\d{6}_(?:[\da-z]{25}_)?[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.duckdb(?:\.wal)?$/;

/**
 * ie: `crossquery_20261223T122309_<key>_<uuid>.duckdb`. Never used by another
 * process, even for the same query.
 */
export const createScratchFileName = (key: string | undefined): string => {
  const date = new Date()
    .toISOString()
    .replaceAll(/[-:]/g, "")
    .replace(/\..*$/, "");
  return `${["crossquery", date, key, randomUUID()].filter(Boolean).join("_")}.duckdb`;
};

/** Whether it's the name of a file created by a `CrossQuery`. */
export const isScratchFileName = (name: string): boolean =>
  scratchFileName.test(name);

/**
 * @throws {Error} when the directory is empty or blank
 */
export const resolveScratchDirectory = (directory: string): string => {
  if (typeof directory !== "string" || directory.trim() === "") {
    throw new Error("The storage directory must be a non empty string");
  }
  return path.resolve(/*turbopackIgnore: true*/ directory);
};

export const getErrorCode = (error: unknown): string | undefined =>
  (error as NodeJS.ErrnoException | undefined)?.code;

/** In use (ie: by an antivirus): the code depends on the system. */
const isInUse = (error: unknown): boolean =>
  ["EBUSY", "EPERM", "EACCES"].includes(getErrorCode(error) ?? "");

/**
 * Delete the file of a database and its `.wal`, if they exist.
 *
 * `maxAttempts`: 1 by default. A file in use is tried again with an exponential
 * backoff and jitter, like the queries: 0-50ms, 0-100ms, 0-200ms...
 *
 * @throws {Error} when the system refuses it
 */
export const deleteScratchFile = async (
  file: string,
  maxAttempts = 1
): Promise<void> => {
  for (let attempt = 1; ; attempt++) {
    try {
      // both, before going on: a late deletion could remove the `.wal` of a load
      // oxlint-disable-next-line no-await-in-loop -- attempts are sequential
      const results = await Promise.allSettled(
        [file, `${file}.wal`].map(
          async (name) => await fs.rm(name, { force: true })
        )
      );
      const failed = results.find((result) => result.status === "rejected");
      if (failed === undefined) {
        return;
      }
      throw failed.reason;
    } catch (error) {
      if (attempt >= maxAttempts || !isInUse(error)) {
        throw error;
      }
    }
    // oxlint-disable-next-line no-await-in-loop -- attempts are sequential
    await sleep(Math.random() * 50 * 2 ** (attempt - 1));
  }
};

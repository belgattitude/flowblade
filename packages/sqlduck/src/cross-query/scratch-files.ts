import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";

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

/**
 * Delete the file of a database and its `.wal`, if they exist.
 *
 * @throws {Error} when the system refuses it
 */
export const deleteScratchFile = async (file: string): Promise<void> => {
  await Promise.all(
    [file, `${file}.wal`].map(async (name) => await rm(name, { force: true }))
  );
};

export const getErrorCode = (error: unknown): string | undefined =>
  (error as NodeJS.ErrnoException | undefined)?.code;

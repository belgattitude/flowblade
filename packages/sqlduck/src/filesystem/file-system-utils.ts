import fs from "node:fs";
// eslint-disable-next-line unicorn/import-style
import path, { basename, dirname } from "node:path";

import type { Logger } from "@logtape/logtape";

import { sqlduckDefaultLogtapeLogger } from "../logger/sqlduck-default-logtape-logger.ts";
import { getErrorMessage } from "../utils/get-error-message.ts";

type ParsedPath = { directory: string; filename: string };

export class FileSystemUtils {
  readonly #logger: Logger;
  constructor(params?: { logger?: Logger }) {
    this.#logger =
      params?.logger ??
      sqlduckDefaultLogtapeLogger.with({
        source: "FileSystemUtils",
      });
  }
  /**
   * Create a directory recursively if it doesn't exist
   *
   * @throws {Error} when the directory can't be created (an already existing directory is ignored)
   */
  createDirectory = (path: string, recursive = true) => {
    try {
      fs.mkdirSync(path, { recursive });
      this.#logger.debug("Successfully created directory '{path}'", {
        path,
        recursive: true,
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        this.#logger.warning(
          "Couldn't create directory '{path}': {errorMessage}",
          {
            path,
            errorMessage: getErrorMessage(error),
            recursive: true,
          }
        );
        throw error;
      }
    }
  };
  /**
   * Create a directory recursively if it doesn't exist and ensure it's writable
   *
   * @throws {Error} when the directory can't be created, when the path isn't a directory or when it isn't writable
   */
  createAndEnsureWritableDirectory = (
    label: string,
    path: string | undefined
  ) => {
    if (path === undefined) {
      return;
    }
    if (!fs.existsSync(path)) {
      try {
        this.createDirectory(path);
      } catch (error) {
        throw new Error(
          `Failed to create ${label} '${path}' - ${(error as Error)?.message ?? ""}`,
          { cause: error }
        );
      }
    }
    const stats = fs.statSync(path);
    if (!stats.isDirectory()) {
      throw new Error(`${label} '${path}' must be a directory`);
    }
    try {
      fs.accessSync(path, fs.constants.W_OK);
    } catch (error) {
      throw new Error(`${label} '${path}' must be writable`, { cause: error });
    }
  };

  /**
   * Check if a path is a regular file and exists
   */
  isFile = (path: string): boolean => {
    try {
      const stats = fs.statSync(path);
      return stats.isFile();
    } catch {
      return false;
    }
  };

  /**
   * Check if a path is a directory and exists
   */
  isDirectory = (path: string): boolean => {
    try {
      const stats = fs.statSync(path);
      return stats.isDirectory();
    } catch {
      return false;
    }
  };

  /**
   * Split a path into its directory and filename
   *
   * @throws {Error} when the path has no directory or no filename
   */
  parsePath = (path: string): ParsedPath => {
    const dir = dirname(path);
    if (dir.trim() === "") {
      throw new Error(`Invalid path, missing directory '${path}'`);
    }
    const base = basename(path);
    if (base.trim() === "") {
      throw new Error(`Invalid path, missing filename '${path}'`);
    }
    return { directory: dir, filename: base };
  };

  removeFileIfExists = (path: string): boolean => {
    try {
      fs.rmSync(path);
      return true;
    } catch {
      return false;
    }
  };

  /**
   * Check whether two paths (file, directory...) are identical by comparing their real paths.
   * Returns false if either path doesn't exist.
   */
  isSamePath = (path1: string, path2: string): boolean => {
    if (
      typeof path1 !== "string" ||
      typeof path2 !== "string" ||
      path1.trim().length === 0 ||
      path2.trim().length === 0
    ) {
      return false;
    }
    return path.resolve(path1) === path.resolve(path2);
  };

  /**
   * Check whether two paths (file, directory...) exists and are identical by comparing their real paths.
   * Returns false if either path doesn't exist.
   */
  isSamePathAndExists = (path1: string, path2: string): boolean => {
    if (
      typeof path1 !== "string" ||
      typeof path2 !== "string" ||
      path1.trim().length === 0 ||
      path2.trim().length === 0
    ) {
      return false;
    }
    return (
      fs.existsSync(path1) &&
      fs.existsSync(path2) &&
      fs.realpathSync(path1) === fs.realpathSync(path2)
    );
  };

  /**
   * Return directory and filename as absolute directory (cross-platform)
   *
   * @throws {Error} when `dirname` or `filename` isn't a non empty string
   */
  join = (params: { dirname: string; filename: string }): string => {
    const { dirname, filename } = params;
    if (
      typeof dirname !== "string" ||
      typeof filename !== "string" ||
      dirname.trim().length === 0 ||
      filename.trim().length === 0
    ) {
      throw new Error(
        "dirname and filename parameters must be non empty string"
      );
    }

    const combinedPath = path.join(dirname, filename);
    return path.resolve(combinedPath);
  };

  /**
   * Return the filesize in bytes or null either if the file doesn't exist or if the path is not a file
   */
  getFileSize = (path: string): number | null => {
    const stats = fs.statSync(path, { throwIfNoEntry: false });
    if (stats === undefined) {
      return null;
    }
    if (stats.isFile()) {
      return stats.size;
    }
    return null;
  };
}

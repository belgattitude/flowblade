import "server-only";
import fs from "node:fs";
import path from "node:path";

import type { DuckdbDatasource } from "@flowblade/source-duckdb";
import { sql } from "@flowblade/sql-tag";

export interface DuckdbVersionInfo {
  /** e.g. "v1.5.6" */
  version: string;
  sourceId: string;
  codename: string;
  /** e.g. "linux_amd64" */
  platform: string;
  /** Threads the connection really uses: DUCKDB_THREADS, or all the cores when not set */
  threads: number;
  /** Memory limit the connection really uses, e.g. "1.8 GiB": DUCKDB_MEMORY_LIMIT, or 80% of the RAM when not set */
  memoryLimit: string;
  /** Where DuckDB spills: DUCKDB_TEMP_DIRECTORY, or ".tmp" in the working directory when not set */
  tempDirectory: string;
  /** e.g. "90% of available disk space" */
  maxTempDirectorySize: string;
  /** Size of the temp files right now */
  tempFilesBytes: number;
  tempFilesCount: number;
}

export interface DuckdbExtensionInfo {
  name: string;
  version: string;
  /** e.g. STATICALLY_LINKED, REPOSITORY */
  installMode: string;
  description: string;
  /** False when installed but not loaded in the connection */
  loaded: boolean;
  /** File of a repository extension, "(BUILT-IN)" for the static ones */
  installPath: string;
  /** Size of the installed file, null when built-in or not readable */
  sizeBytes: number | null;
}

export interface DuckdbInfo extends DuckdbVersionInfo {
  /** Loaded or installed extensions, loaded first then by name */
  extensions: DuckdbExtensionInfo[];
}

const getFileSize = (file: string): number | null => {
  // "(BUILT-IN)" for the static ones
  if (file === "" || file.startsWith("(")) {
    return null;
  }
  try {
    // Relative to the working directory, like DUCKDB_EXTENSION_DIRECTORY
    return fs.statSync(path.resolve(file)).size;
  } catch {
    return null;
  }
};

export class DuckdbInfoRepo {
  readonly #ds: DuckdbDatasource;
  readonly clsName = "DuckdbInfoRepo";
  constructor(ds: DuckdbDatasource) {
    this.#ds = ds;
  }

  getInfo = async (): Promise<DuckdbInfo> => {
    const versionResult = await this.#ds.query(
      sql<DuckdbVersionInfo>`
        select
          library_version as version,
          source_id as sourceId,
          codename,
          (select platform from pragma_platform()) as platform,
          current_setting('threads')::INTEGER as threads,
          current_setting('memory_limit') as memoryLimit,
          current_setting('temp_directory') as tempDirectory,
          current_setting('max_temp_directory_size') as maxTempDirectorySize,
          (select coalesce(sum(size), 0)::DOUBLE from duckdb_temporary_files()) as tempFilesBytes,
          (select count(*)::INTEGER from duckdb_temporary_files()) as tempFilesCount
        from pragma_version()
      `,
      { name: `${this.clsName}::version` }
    );
    if (versionResult.error) {
      throw new Error(versionResult.error.message);
    }
    const version = versionResult.data?.[0];
    if (version === undefined) {
      throw new Error("DuckDB returned no version");
    }

    const extensionsResult = await this.#ds.query(
      sql<Omit<DuckdbExtensionInfo, "sizeBytes">>`
        select
          extension_name as name,
          coalesce(extension_version, '') as version,
          coalesce(install_mode, '') as installMode,
          coalesce(description, '') as description,
          loaded,
          coalesce(install_path, '') as installPath
        from duckdb_extensions()
        where loaded or installed
        order by loaded desc, extension_name
      `,
      { name: `${this.clsName}::extensions` }
    );
    if (extensionsResult.error) {
      throw new Error(extensionsResult.error.message);
    }

    const extensions = (extensionsResult.data ?? []).map((extension) => {
      return {
        ...extension,
        sizeBytes: getFileSize(extension.installPath),
      };
    });
    return { ...version, extensions };
  };
}

import type { DuckDBConnection } from "@duckdb/node-api";
import type { Logger } from "@logtape/logtape";

import { sqlduckDefaultLogtapeLogger } from "../../logger/sqlduck-default-logtape-logger.ts";
import { quoteValue } from "../../utils/quote-value.ts";
import { ManagerQueryExecutor } from "../core/manager-query-executor.ts";

// Extension names are identifiers (ie: fts, httpfs, spatial)
const extensionNameRegexp = /^[a-z_][a-z0-9_]*$/i;

export class DuckExtensionsManager {
  readonly #conn: DuckDBConnection;
  readonly #logger: Logger;
  readonly #executor: ManagerQueryExecutor;
  readonly className = "DuckExtensionsManager";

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
   * Install an extension
   *
   * @throws {Error} when the name isn't a valid extension name, or when the install fails
   */
  install = async (
    name: string,
    params?: {
      force?: boolean;
    }
  ): Promise<true> => {
    const { force } = params ?? {};
    if (!extensionNameRegexp.test(name)) {
      throw new Error(`Invalid extension name '${name}'`);
    }
    await this.#executor.getRowObjectsJS(
      "install",
      `${force === true ? "FORCE " : ""} INSTALL ${name}`
    );
    return true;
  };

  /**
   * Load an installed extension. A no-op when it is already loaded.
   *
   * @throws {Error} when the name isn't a valid extension name, or when the load fails (ie: not installed)
   *
   * @example
   * ```typescript
   * const extensions = new DuckExtensionsManager(conn);
   * await extensions.install("azure");
   * await extensions.load("azure");
   * ```
   */
  load = async (name: string): Promise<true> => {
    if (!extensionNameRegexp.test(name)) {
      throw new Error(`Invalid extension name '${name}'`);
    }
    await this.#executor.getRowObjectsJS("load", `LOAD ${name}`);
    return true;
  };

  search = async (filters?: { installed?: boolean; name?: string }) => {
    const { installed, name } = filters ?? {};

    const conditions = [
      installed === undefined
        ? ""
        : `installed = ${installed ? "true" : "false"}`,
      name === undefined ? "" : `extension_name = ${quoteValue(name)}`,
    ].filter(Boolean);

    const where =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const rows = await this.#executor.getRowObjectsJS<{
      extension_name: string;
      installed: boolean;
      description: string;
    }>(
      "showExtensions",
      `
         SELECT extension_name, installed, description
         FROM duckdb_extensions()
         ${where}
         ORDER BY extension_name
      `
    );
    return rows;
  };
}

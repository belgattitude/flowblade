import { crossDatabase } from "@/server/config/cross-database.config.ts";
import { dsDuckdbMemory } from "@/server/config/ds.duckdb-memory.config.ts";

import { CrossDatabaseTablesRepo } from "./cross-database-tables.repo.ts";
import type {
  CrossDatabaseMemory,
  CrossDatabaseStorage,
  CrossDatabaseTable,
} from "./cross-database-tables.repo.ts";

export interface CrossDatabaseTableWithCache extends CrossDatabaseTable {
  /** Only for the cached tables known by the cache of this process */
  cache?: {
    /** ie: kysely/pg */
    sourceDatabase?: string;
    loadedAt: number;
    /** Time the first call spent loading the table */
    loadTimeMs: number;
    expiresAt: number;
    ttlMs: number;
    tags: readonly string[];
    namespace: string;
    inUse: number;
  };
}

/** The cross database tables in DuckDB, or why they could not be read */
export const getCrossDatabaseTables = async (): Promise<{
  tables?: CrossDatabaseTableWithCache[];
  storage?: CrossDatabaseStorage[];
  memory?: CrossDatabaseMemory;
  error?: string;
}> => {
  try {
    const repo = new CrossDatabaseTablesRepo(dsDuckdbMemory);
    const tables = await repo.getTables();
    const { databases, memory } = await repo.getStorage([
      ...new Set(tables.map((table) => table.database)),
    ]);
    const entries = new Map(
      crossDatabase.cache.entries().map((e) => [e.tableName, e])
    );
    return {
      tables: tables.map((table): CrossDatabaseTableWithCache => {
        // the full name is qualified with the database and the schema
        const entry = [...entries.values()].find((e) =>
          e.tableName.endsWith(table.name)
        );
        return entry === undefined
          ? table
          : {
              ...table,
              cache: {
                ...(entry.sourceDatabase === undefined
                  ? {}
                  : { sourceDatabase: entry.sourceDatabase }),
                loadedAt: entry.loadedAt.getTime(),
                loadTimeMs: entry.loadTimeMs,
                expiresAt: entry.expiresAt.getTime(),
                ttlMs: entry.expiresAt.getTime() - entry.loadedAt.getTime(),
                tags: entry.tags,
                namespace: entry.namespace,
                inUse: entry.inUse,
              },
            };
      }),
      storage: databases,
      ...(memory === undefined ? {} : { memory }),
    };
  } catch (error) {
    return {
      error: `Could not read the cross database tables: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
};

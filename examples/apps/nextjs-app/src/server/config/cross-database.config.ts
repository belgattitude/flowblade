import { getOrCreateCrossDatabase } from "@flowblade/sqlduck/cross-database";
import { NativeChunkAppenderStrategy } from "@flowblade/sqlduck/loader";

import { DemoCrossDatabaseRepo } from "@/features/demo/cross-database/server/demo-cross-database.repo";
import { dsDuckdbMemory } from "@/server/config/ds.duckdb-memory.config";
import { dsKyselyPg } from "@/server/config/ds.kysely-pg.config";

/**
 * Saved in globalThis: the API route and the pages are bundled separately
 * (and hot reloaded), every copy of this module shares one instance, so one
 * cache of materialized tables.
 */
export const crossDatabase = getOrCreateCrossDatabase("demo-cross-database", {
  duckdb: dsDuckdbMemory,
  // writes the data chunks directly in the native DuckDB vectors
  strategy: new NativeChunkAppenderStrategy(),
});

export const demoCrossDatabaseRepo = new DemoCrossDatabaseRepo({
  cross: crossDatabase,
  dsPg: dsKyselyPg,
});

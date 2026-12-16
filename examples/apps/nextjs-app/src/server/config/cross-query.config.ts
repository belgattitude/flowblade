import { getOrCreateCrossQuery } from "@flowblade/sqlduck/cross-query";
import { NativeChunkAppenderStrategy } from "@flowblade/sqlduck/loader";

import { DemoCrossQueryRepo } from "@/features/demo/cross-query/server/demo-cross-query.repo";
import { dsDuckdbMemory } from "@/server/config/ds.duckdb-memory.config";
import { dsKyselyPg } from "@/server/config/ds.kysely-pg.config";

/**
 * Saved in globalThis: the API route and the pages are bundled separately
 * (and hot reloaded), every copy of this module shares one instance, so one
 * cache of materialized tables.
 */
export const crossQuery = getOrCreateCrossQuery("demo-cross-query", {
  duckdb: dsDuckdbMemory,
  // writes the data chunks directly in the native DuckDB vectors
  strategy: new NativeChunkAppenderStrategy(),
});

export const demoCrossQueryRepo = new DemoCrossQueryRepo({
  cross: crossQuery,
  dsPg: dsKyselyPg,
});

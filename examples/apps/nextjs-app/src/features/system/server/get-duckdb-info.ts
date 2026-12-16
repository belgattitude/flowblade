import { dsDuckdbMemory } from "@/server/config/ds.duckdb-memory.config.ts";

import { DuckdbInfoRepo } from "./duckdb-info.repo.ts";

/** The DuckDB info, or why it could not be read */
export const getDuckdbInfo = async () => {
  try {
    return { info: await new DuckdbInfoRepo(dsDuckdbMemory).getInfo() };
  } catch (error) {
    return {
      error: `Could not read DuckDB info: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
};

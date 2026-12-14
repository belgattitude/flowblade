import { CrossDatabaseTablesCard } from "@/features/system/components/cross-database-tables-card.tsx";
import { getCrossDatabaseTables } from "@/features/system/server/get-cross-database-tables.ts";

/** Server rendered: the tables `CrossDatabase` holds in DuckDB right now */
export const SystemCrossdbPage = async () => {
  const crossDatabase = await getCrossDatabaseTables();
  return (
    <CrossDatabaseTablesCard
      tables={crossDatabase.tables}
      storage={crossDatabase.storage}
      memory={crossDatabase.memory}
      error={crossDatabase.error}
      now={Date.now()}
    />
  );
};

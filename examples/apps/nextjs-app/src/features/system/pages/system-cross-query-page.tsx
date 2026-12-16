import { CrossQueryTablesCard } from "@/features/system/components/cross-query-tables-card.tsx";
import { getCrossQueryTables } from "@/features/system/server/get-cross-query-tables.ts";

/** Server rendered: the tables `CrossQuery` holds in DuckDB right now */
export const SystemCrossQueryPage = async () => {
  const crossQuery = await getCrossQueryTables();
  return (
    <CrossQueryTablesCard
      tables={crossQuery.tables}
      storage={crossQuery.storage}
      memory={crossQuery.memory}
      error={crossQuery.error}
      now={Date.now()}
    />
  );
};

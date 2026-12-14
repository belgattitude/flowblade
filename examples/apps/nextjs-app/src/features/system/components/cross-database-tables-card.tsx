import { DatabaseIcon, TableIcon } from "lucide-react";
import type { FC } from "react";

import { cn } from "@/components/utils.ts";
import type {
  CrossDatabaseMemory,
  CrossDatabaseStorage,
} from "@/features/system/server/cross-database-tables.repo.ts";
import type { CrossDatabaseTableWithCache } from "@/features/system/server/get-cross-database-tables.ts";
import { formatNumber } from "@/lib/utils/format-number.ts";

import { formatDuration } from "./format-duration.ts";
import { SystemCard, SystemCardSection } from "./system-card.tsx";

interface Props {
  tables?: CrossDatabaseTableWithCache[];
  storage?: CrossDatabaseStorage[];
  memory?: CrossDatabaseMemory;
  error?: string;
  /** Time of the render, for the remaining ttl */
  now: number;
  className?: string;
}

const expiresIn = (expiresAt: number, now: number): string =>
  expiresAt <= now ? "expired" : `in ${formatDuration(expiresAt - now)}`;

/** The tables `CrossDatabase` holds in DuckDB right now */
export const CrossDatabaseTablesCard: FC<Props> = ({
  tables,
  storage,
  memory,
  error,
  now,
  className,
}) => (
  <SystemCard
    icon={TableIcon}
    title="Cross database tables"
    className={cn("max-w-none", className)}
    aside={
      tables === undefined ? undefined : (
        <span className="text-xs text-muted-foreground">
          {tables.length} table{tables.length === 1 ? "" : "s"}
        </span>
      )
    }
  >
    <SystemCardSection>
      {error !== undefined && (
        <p className="text-xs wrap-break-word text-destructive">{error}</p>
      )}
      {tables?.length === 0 && (
        <p className="text-xs text-muted-foreground">
          None: the sources are loaded for a call then dropped, unless they have
          a <span className="font-mono">cache</span>.
        </p>
      )}
      {tables !== undefined && tables.length > 0 && (
        <table className="w-full text-left text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">Source</th>
              <th className="py-1 font-medium">From</th>
              <th className="py-1 font-medium">Kind</th>
              <th className="py-1 font-medium">Storage</th>
              <th className="py-1 font-medium">Table</th>
              <th className="py-1 text-right font-medium">Columns</th>
              <th className="py-1 text-right font-medium">Rows (est.)</th>
              <th className="py-1 text-right font-medium">Load time</th>
              <th className="py-1 text-right font-medium">TTL</th>
              <th className="py-1 text-right font-medium">Expires</th>
              <th className="py-1 ps-3 font-medium">Tags</th>
            </tr>
          </thead>
          <tbody>
            {tables.map((table) => (
              <tr
                key={`${table.database}.${table.schema}.${table.name}`}
                className="border-t"
              >
                <td className="py-1 font-medium">{table.alias}</td>
                <td className="py-1 font-mono">
                  {table.cache?.sourceDatabase ?? "-"}
                </td>
                <td className="py-1">
                  {table.kind === "cached" ? "Cached" : "In use"}
                </td>
                <td className="py-1" title={table.path ?? undefined}>
                  {table.storage === "memory" ? "Memory" : "Disk"}
                </td>
                <td className="py-1 font-mono">{table.name}</td>
                <td className="py-1 text-right tabular-nums">
                  {table.columns}
                </td>
                <td className="py-1 text-right tabular-nums">
                  {formatNumber(table.estimatedRows)}
                </td>
                <td
                  className="py-1 text-right tabular-nums"
                  title="Time the first call spent loading the table from its source"
                >
                  {table.cache === undefined
                    ? "-"
                    : formatDuration(table.cache.loadTimeMs)}
                </td>
                <td className="py-1 text-right tabular-nums">
                  {table.cache === undefined
                    ? "-"
                    : formatDuration(table.cache.ttlMs)}
                </td>
                <td
                  className="py-1 text-right tabular-nums"
                  title={
                    table.cache === undefined
                      ? "Not in the cache of this process"
                      : new Date(table.cache.expiresAt).toISOString()
                  }
                >
                  {table.cache === undefined
                    ? "-"
                    : expiresIn(table.cache.expiresAt, now)}
                </td>
                <td className="py-1 ps-3">
                  {table.cache?.tags.join(", ") ?? ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </SystemCardSection>
    {storage !== undefined && storage.length > 0 && (
      <SystemCardSection icon={DatabaseIcon} title="Storage">
        <table className="w-full text-left text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">Database</th>
              <th className="py-1 font-medium">Storage</th>
              <th className="py-1 font-medium">File</th>
              <th className="py-1 text-right font-medium">File size</th>
              <th className="py-1 text-right font-medium">WAL</th>
            </tr>
          </thead>
          <tbody>
            {storage.map((db) => (
              <tr key={db.database} className="border-t">
                <td className="py-1 font-medium">{db.database}</td>
                <td className="py-1">
                  {db.storage === "memory" ? "Memory" : "Disk"}
                </td>
                <td className="py-1 font-mono">{db.path ?? "-"}</td>
                <td className="py-1 text-right tabular-nums">
                  {db.storage === "memory" ? "-" : db.fileSize}
                </td>
                <td className="py-1 text-right tabular-nums">
                  {db.storage === "memory" ? "-" : db.walSize}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {memory !== undefined && (
          <p className="text-xs text-muted-foreground">
            DuckDB memory: {memory.usage} used of {memory.limit}
          </p>
        )}
      </SystemCardSection>
    )}
  </SystemCard>
);

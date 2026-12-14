import { FolderIcon, HardDriveIcon, LayersIcon } from "lucide-react";
import prettyBytes from "pretty-bytes";
import type { FC } from "react";

import type { DuckdbInfo } from "@/features/system/server/duckdb-info.repo.ts";
import type { StorageVolume } from "@/features/system/server/storage-info.ts";

import {
  StatCell,
  StatGrid,
  SystemCard,
  SystemCardSection,
  USAGE_TEXT_CLASS_NAMES,
  UsageMeter,
} from "./system-card.tsx";

interface Props {
  info: Pick<
    DuckdbInfo,
    | "tempDirectory"
    | "maxTempDirectorySize"
    | "tempFilesBytes"
    | "tempFilesCount"
  >;
  /** DUCKDB_TEMP_DIRECTORY, undefined when not set */
  configuredTempDirectory: string | undefined;
  /** The temp directory resolved against the working directory, as DuckDB does */
  resolvedPath: string;
  /** Disk of the temp directory, or of its parent when not created yet */
  volume: StorageVolume;
  className?: string;
}

/** Where DuckDB spills the queries that do not fit in its memory limit */
export const DuckdbTempCard: FC<Props> = ({
  info,
  configuredTempDirectory,
  resolvedPath,
  volume,
  className,
}) => {
  const isDefault = configuredTempDirectory === undefined;
  return (
    <SystemCard icon={FolderIcon} title="Temp directory" className={className}>
      <SystemCardSection>
        <StatGrid>
          <StatCell
            label="DUCKDB_TEMP_DIRECTORY"
            value={configuredTempDirectory ?? "Not set"}
            hint={
              isDefault
                ? "Not set in the env: DuckDB spills to .tmp in the working directory"
                : "Set in the env"
            }
            wide
          />
          <StatCell
            label="Used by DuckDB"
            value={info.tempDirectory}
            hint="current_setting('temp_directory'): relative to the working directory of the app"
            valueClassName={isDefault ? USAGE_TEXT_CLASS_NAMES.high : undefined}
          />
          <StatCell
            label="Created"
            value={volume.exists ? "Yes" : "Not yet"}
            hint="DuckDB creates it on the first spill"
          />
          <StatCell
            label="Resolved path"
            value={resolvedPath}
            hint={
              isDefault
                ? "In a container, its writable layer: lost on restart and not on the shared volume"
                : undefined
            }
            wide
            wrap
          />
        </StatGrid>
      </SystemCardSection>
      <SystemCardSection icon={LayersIcon} title="Spill">
        <StatGrid columns={3}>
          <StatCell
            label="Spilled now"
            value={prettyBytes(info.tempFilesBytes, { binary: true })}
            hint="Temp files DuckDB holds right now: queries that did not fit in memory"
          />
          <StatCell
            label="Files"
            value={info.tempFilesCount.toString()}
            hint="duckdb_temporary_files()"
          />
          <StatCell
            label="Max size"
            value={info.maxTempDirectorySize}
            hint="max_temp_directory_size"
            wrap
          />
        </StatGrid>
      </SystemCardSection>
      <SystemCardSection icon={HardDriveIcon} title="Disk">
        {volume.error === null ? (
          <>
            {volume.measuredPath !== null && (
              <p className="text-xs text-muted-foreground">
                Not created yet: disk of{" "}
                <span className="font-mono">{volume.measuredPath}</span>
              </p>
            )}
            <UsageMeter
              usedBytes={volume.totalBytes - volume.freeBytes}
              totalBytes={volume.totalBytes}
            />
          </>
        ) : (
          <p className="text-xs wrap-break-word text-destructive">
            Could not read the disk usage: {volume.error}
          </p>
        )}
      </SystemCardSection>
    </SystemCard>
  );
};

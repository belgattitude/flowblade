import { Badge } from "@examples/base-ui/components/ui/badge";
import { HardDriveIcon, NetworkIcon } from "lucide-react";
import type { FC } from "react";

import type { StorageVolume } from "@/features/system/server/storage-info.ts";

import { SystemCard, SystemCardSection, UsageMeter } from "./system-card.tsx";

interface Props {
  volumes: StorageVolume[];
  className?: string;
}

const KindBadge: FC<{ volume: StorageVolume }> = ({ volume }) => {
  if (volume.kind === null) {
    return null;
  }
  const label = volume.kind === "network" ? "Network" : "Local";
  return (
    <Badge variant="outline" className="ms-auto font-normal">
      {label}
      {volume.fsType !== null && (
        <span className="text-muted-foreground">{volume.fsType}</span>
      )}
    </Badge>
  );
};

const VolumeUsage: FC<{ volume: StorageVolume }> = ({ volume }) => {
  if (volume.error !== null) {
    return (
      <p className="text-xs wrap-break-word text-destructive">
        Could not read the disk usage: {volume.error}
      </p>
    );
  }
  if (!volume.exists && volume.measuredPath === null) {
    return <p className="text-xs text-destructive">Directory not found</p>;
  }
  return (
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
  );
};

/** The directories the app writes to, local or network mounted */
export const StorageCard: FC<Props> = ({ volumes, className }) => (
  <SystemCard icon={HardDriveIcon} title="Storage" className={className}>
    {volumes.length === 0 && (
      <p className="text-xs text-muted-foreground">No directory configured</p>
    )}
    {volumes.map((volume) => (
      <SystemCardSection
        key={volume.path}
        icon={volume.kind === "network" ? NetworkIcon : HardDriveIcon}
        title={volume.label}
      >
        <div className="flex items-center gap-2">
          <span
            className="truncate font-mono text-xs text-muted-foreground"
            title={volume.path}
          >
            {volume.path}
          </span>
          <KindBadge volume={volume} />
        </div>
        <VolumeUsage volume={volume} />
      </SystemCardSection>
    ))}
  </SystemCard>
);

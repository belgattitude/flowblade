import os from "node:os";

import { RuntimeInfoCard } from "@/features/system/components/runtime-info-card.tsx";
import type { RuntimeInfo } from "@/features/system/components/runtime-info-card.tsx";
import { StorageCard } from "@/features/system/components/storage-card.tsx";
import { systemCardGridClassName } from "@/features/system/components/system-card.tsx";
import { SystemInfoCard } from "@/features/system/components/system-info-card.tsx";
import { getCpuInfo } from "@/features/system/server/cpu-info.ts";
import { getDuckdbInfo } from "@/features/system/server/get-duckdb-info.ts";
import { getOsInfo } from "@/features/system/server/os-info.ts";
import { getStorageVolume } from "@/features/system/server/storage-info.ts";

import { serverEnv } from "../../../env/server.env.mjs";

/** The directories the app writes to, DuckDB's temp one as DuckDB really uses it */
const getStorageVolumes = (duckdbTempDirectory: string | undefined) =>
  [
    {
      label: "DuckDB temp directory",
      path: duckdbTempDirectory ?? serverEnv.DUCKDB_TEMP_DIRECTORY,
    },
    {
      label: "Shared volume",
      path: serverEnv.CONTAINER_SHARED_VOLUME_DIRECTORY,
    },
  ]
    .filter(
      (volume): volume is { label: string; path: string } =>
        volume.path !== undefined && volume.path !== ""
    )
    .map(({ label, path }) => getStorageVolume(label, path));

const getRuntime = (): RuntimeInfo => {
  const bunVersion = process.versions.bun;
  return bunVersion === undefined
    ? { name: "Node.js", version: process.versions.node }
    : { name: "Bun", version: bunVersion };
};

/** Server rendered: memory, cpu, storage and runtime */
export const SystemInfoPage = async () => {
  const duckdb = await getDuckdbInfo();
  return (
    <div className={systemCardGridClassName}>
      <SystemInfoCard
        freeMemory={os.freemem()}
        totalMemory={os.totalmem()}
        cpu={getCpuInfo()}
      />
      <StorageCard volumes={getStorageVolumes(duckdb.info?.tempDirectory)} />
      <RuntimeInfoCard runtime={getRuntime()} os={getOsInfo()} />
    </div>
  );
};

import path from "node:path";

import {
  DuckdbExtensionsCard,
  DuckdbInfoCard,
} from "@/features/system/components/duckdb-info-card.tsx";
import { DuckdbTempCard } from "@/features/system/components/duckdb-temp-card.tsx";
import { systemCardGridClassName } from "@/features/system/components/system-card.tsx";
import { getCpuInfo } from "@/features/system/server/cpu-info.ts";
import { getDuckdbBinary } from "@/features/system/server/duckdb-binary.ts";
import { getDuckdbInfo } from "@/features/system/server/get-duckdb-info.ts";
import { getStorageVolume } from "@/features/system/server/storage-info.ts";

import { serverEnv } from "../../../env/server.env.mjs";

/** Server rendered: the DuckDB settings, temp directory and extensions */
export const SystemDuckdbPage = async () => {
  const duckdb = await getDuckdbInfo();
  const duckdbThreads = {
    configuredThreads: serverEnv.DUCKDB_THREADS,
    configuredMemoryLimit: serverEnv.DUCKDB_MEMORY_LIMIT,
    cpuLimit: getCpuInfo().cgroupCpuLimit,
  };
  const binary = getDuckdbBinary();
  return (
    <div className={systemCardGridClassName}>
      {duckdb.info === undefined ? (
        <DuckdbInfoCard
          error={duckdb.error}
          binary={binary}
          {...duckdbThreads}
        />
      ) : (
        <>
          <DuckdbInfoCard
            info={duckdb.info}
            binary={binary}
            {...duckdbThreads}
          />
          <DuckdbTempCard
            info={duckdb.info}
            configuredTempDirectory={serverEnv.DUCKDB_TEMP_DIRECTORY}
            // DuckDB resolves a relative temp_directory against the working directory
            resolvedPath={path.resolve(duckdb.info.tempDirectory)}
            volume={getStorageVolume(
              "DuckDB temp directory",
              duckdb.info.tempDirectory
            )}
          />
          <DuckdbExtensionsCard extensions={duckdb.info.extensions} />
        </>
      )}
    </div>
  );
};

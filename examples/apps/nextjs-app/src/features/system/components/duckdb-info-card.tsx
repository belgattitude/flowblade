import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@examples/base-ui/components/ui/collapsible";
import {
  ChevronRightIcon,
  CpuIcon,
  MemoryStickIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  DatabaseIcon,
  PackageIcon,
  PuzzleIcon,
} from "lucide-react";
import prettyBytes from "pretty-bytes";
import type { FC } from "react";

import { cn } from "@/components/utils.ts";
import type { DuckdbBinary } from "@/features/system/server/duckdb-binary.ts";
import type {
  DuckdbExtensionInfo,
  DuckdbInfo,
} from "@/features/system/server/duckdb-info.repo.ts";

import {
  USAGE_TEXT_CLASS_NAMES,
  SectionHeading,
  StatCell,
  StatGrid,
  SystemCard,
  SystemCardSection,
} from "./system-card.tsx";

type Props = {
  /** The DuckDB library, null when not found */
  binary: DuckdbBinary | null;
  /** DUCKDB_THREADS, undefined when not set */
  configuredThreads: string | undefined;
  /** DUCKDB_MEMORY_LIMIT, e.g. "2GB", undefined when not set */
  configuredMemoryLimit: string | undefined;
  /** CPUs the container may use, null when unlimited or unknown */
  cpuLimit: number | null;
  className?: string;
} & ({ info: DuckdbInfo; error?: never } | { info?: never; error: string });

const formatSize = (bytes: number) => prettyBytes(bytes, { binary: true });

/** The file, and on macOS why it is about twice the size of a Linux build */
const getBinaryHint = (binary: DuckdbBinary): string => {
  if (binary.slices === null) {
    return binary.path;
  }
  const running = binary.slices.find((s) => s.arch === binary.runningArch);
  return [
    binary.path,
    "",
    `macOS universal binary: ${binary.slices
      .map((s) => `${s.arch} ${formatSize(s.sizeBytes)}`)
      .join(" + ")}.`,
    running === undefined
      ? "Only the slice of the running architecture is loaded."
      : `Only the ${running.arch} slice (${formatSize(running.sizeBytes)}) is loaded.`,
    "A Linux build holds a single architecture: about half this size.",
  ].join("\n");
};

const isBuiltIn = (extension: DuckdbExtensionInfo) =>
  extension.installMode === "STATICALLY_LINKED";

export const DuckdbInfoCard: FC<Props> = ({
  info,
  error,
  binary,
  configuredThreads,
  configuredMemoryLimit,
  cpuLimit,
  className,
}) => (
  <SystemCard icon={DatabaseIcon} title="DuckDB" className={className}>
    {info === undefined ? (
      <p className="text-sm text-destructive">{error}</p>
    ) : (
      <>
        <SystemCardSection>
          <StatGrid>
            <StatCell label="Version" value={info.version} />
            <StatCell label="Codename" value={info.codename} />
            <StatCell label="Platform" value={info.platform} />
            <StatCell
              label="Binary size"
              value={
                binary === null
                  ? "Unknown"
                  : prettyBytes(binary.sizeBytes, { binary: true })
              }
              hint={binary === null ? undefined : getBinaryHint(binary)}
              showHintIcon={binary !== null && binary.slices !== null}
            />
          </StatGrid>
        </SystemCardSection>
        <SystemCardSection icon={CpuIcon} title="Threads">
          <ThreadStats
            threads={info.threads}
            configuredThreads={configuredThreads}
            cpuLimit={cpuLimit}
          />
        </SystemCardSection>
        <SystemCardSection icon={MemoryStickIcon} title="Memory">
          <StatGrid>
            <StatCell
              label="DUCKDB_MEMORY_LIMIT"
              value={configuredMemoryLimit ?? "Not set"}
              hint={
                configuredMemoryLimit === undefined
                  ? "Not set in the env: DuckDB takes 80% of the RAM it sees"
                  : "Set in the env"
              }
            />
            <StatCell
              label="Used by DuckDB"
              value={info.memoryLimit}
              hint={
                configuredMemoryLimit === undefined
                  ? "80% of the machine RAM: in a container the host's, which can exceed the container memory"
                  : "current_setting('memory_limit'), in binary units (2GB shows as 1.8 GiB)"
              }
              valueClassName={
                configuredMemoryLimit === undefined
                  ? USAGE_TEXT_CLASS_NAMES.high
                  : undefined
              }
            />
          </StatGrid>
        </SystemCardSection>
      </>
    )}
  </SystemCard>
);

/** Installed ones first, built-in ones collapsed */
export const DuckdbExtensionsCard: FC<{
  extensions: DuckdbExtensionInfo[];
  className?: string;
}> = ({ extensions, className }) => {
  const installed = extensions.filter((e) => !isBuiltIn(e));
  const builtIn = extensions.filter(isBuiltIn);
  return (
    <SystemCard icon={PuzzleIcon} title="Extensions" className={className}>
      <SystemCardSection
        icon={PackageIcon}
        title={`Installed extensions (${installed.length})`}
      >
        {installed.length === 0 ? (
          <p className="text-xs text-muted-foreground">None installed</p>
        ) : (
          <ExtensionList extensions={installed} showSize />
        )}
      </SystemCardSection>
      <SystemCardSection>
        <Collapsible className="flex flex-col gap-2">
          <CollapsibleTrigger className="group self-start rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            <SectionHeading icon={PuzzleIcon}>
              Built-in extensions ({builtIn.length})
              <ChevronRightIcon className="ms-1 inline size-3.5 text-muted-foreground transition-transform group-data-panel-open:rotate-90" />
            </SectionHeading>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ExtensionList extensions={builtIn} />
          </CollapsibleContent>
        </Collapsible>
      </SystemCardSection>
    </SystemCard>
  );
};

const ThreadStats: FC<{
  threads: number;
  configuredThreads: string | undefined;
  cpuLimit: number | null;
}> = ({ threads, configuredThreads, cpuLimit }) => {
  // More threads than the container may run only adds context switching
  const exceedsLimit = cpuLimit !== null && threads > cpuLimit;
  const notApplied =
    configuredThreads !== undefined && Number(configuredThreads) !== threads;
  let threadsHint = "current_setting('threads')";
  if (exceedsLimit) {
    threadsHint = `More than the container CPU limit (${cpuLimit}): set DUCKDB_THREADS to it`;
  } else if (notApplied) {
    threadsHint =
      "Differs from DUCKDB_THREADS: changed at runtime (SET threads)";
  }
  return (
    <StatGrid>
      <StatCell
        label="DUCKDB_THREADS"
        value={configuredThreads ?? "Not set"}
        hint={
          configuredThreads === undefined
            ? "Not set in the env: DuckDB uses all the cores it sees"
            : "Set in the env"
        }
      />
      <StatCell
        label="Used by DuckDB"
        value={threads.toString()}
        hint={threadsHint}
        valueClassName={
          exceedsLimit || notApplied ? USAGE_TEXT_CLASS_NAMES.high : undefined
        }
      />
    </StatGrid>
  );
};

const LoadedIcon: FC<{ loaded: boolean }> = ({ loaded }) => {
  const label = loaded ? "Loaded" : "Installed, not loaded";
  const Icon = loaded ? CircleCheckIcon : CircleDashedIcon;
  return (
    <span title={label} className="flex">
      <Icon
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0",
          loaded ? "text-emerald-500" : "text-muted-foreground"
        )}
      />
      <span className="sr-only">{label}</span>
    </span>
  );
};

const ExtensionList: FC<{
  extensions: DuckdbExtensionInfo[];
  showSize?: boolean;
}> = ({ extensions, showSize = false }) => (
  <ul className="flex flex-col gap-1">
    {extensions.map((extension) => (
      <li
        key={extension.name}
        className="flex flex-col gap-0.5 rounded-lg bg-muted/40 px-3 py-2"
      >
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm font-medium">
            {extension.name}
          </span>
          <LoadedIcon loaded={extension.loaded} />
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {extension.version}
          </span>
          {showSize && extension.sizeBytes !== null && (
            <span
              className="ms-auto font-mono text-xs text-muted-foreground tabular-nums"
              title={extension.installPath}
            >
              {prettyBytes(extension.sizeBytes, { binary: true })}
            </span>
          )}
        </div>
        {extension.description !== "" && (
          <span className="text-xs text-muted-foreground">
            {extension.description}
          </span>
        )}
      </li>
    ))}
  </ul>
);

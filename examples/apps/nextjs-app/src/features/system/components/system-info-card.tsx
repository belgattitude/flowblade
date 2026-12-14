import { CpuIcon } from "lucide-react";
import type { FC } from "react";

import type { CpuInfo } from "@/features/system/server/cpu-info.ts";
import { formatNumber } from "@/lib/utils/format-number.ts";

import {
  MemorySection,
  StatCell,
  StatGrid,
  SystemCard,
  SystemCardSection,
  USAGE_TEXT_CLASS_NAMES,
} from "./system-card.tsx";

const formatCpus = (cpus: number) =>
  formatNumber(cpus, { maximumFractionDigits: 2 });

interface Props {
  freeMemory: number;
  totalMemory: number;
  cpu: CpuInfo;
  className?: string;
}

export const SystemInfoCard: FC<Props> = ({
  freeMemory,
  totalMemory,
  cpu,
  className,
}) => {
  const { cgroupCpuLimit } = cpu;
  // Node / Bun may see more threads than the container quota lets it run
  const exceedsLimit =
    cgroupCpuLimit !== null && cpu.availableParallelism > cgroupCpuLimit;
  return (
    <SystemCard icon={CpuIcon} title="System" className={className}>
      <MemorySection freeMemory={freeMemory} totalMemory={totalMemory} />
      <SystemCardSection icon={CpuIcon} title="CPU">
        <StatGrid>
          {cpu.model !== null && (
            <StatCell
              label="Model"
              value={cpu.model}
              hint="In a container, the host's CPU"
              wide
              wrap
            />
          )}
        </StatGrid>
        <StatGrid columns={3}>
          <StatCell
            label="Container limit"
            value={
              cgroupCpuLimit === null
                ? "No limit"
                : `${formatCpus(cgroupCpuLimit)} vCPU`
            }
            hint="CPU quota of the container (cgroup): what it may really use"
          />
          <StatCell
            label="Host CPUs"
            value={cpu.hostCpus.toString()}
            hint="Logical CPUs of the machine: the host or VM in a container"
          />
          <StatCell
            label="Available threads"
            value={cpu.availableParallelism.toString()}
            hint={
              exceedsLimit
                ? "More than the container limit: size the thread pools (DuckDB threads…) on the limit"
                : "What Node / Bun reckons it can use"
            }
            valueClassName={
              exceedsLimit ? USAGE_TEXT_CLASS_NAMES.high : undefined
            }
          />
        </StatGrid>
      </SystemCardSection>
    </SystemCard>
  );
};

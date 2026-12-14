import { ClockIcon, MonitorCogIcon, TerminalIcon } from "lucide-react";
import type { FC } from "react";

import type { OsInfo } from "@/features/system/server/os-info.ts";

import { formatAgo } from "./format-ago.ts";
import {
  StatCell,
  StatGrid,
  SystemCard,
  SystemCardSection,
} from "./system-card.tsx";

export type RuntimeInfo = {
  /** "Node.js" or "Bun" */
  name: string;
  version: string;
};

interface Props {
  runtime: RuntimeInfo;
  os: OsInfo;
  className?: string;
}

export const RuntimeInfoCard: FC<Props> = ({ runtime, os, className }) => {
  const { distribution } = os;
  const release = [
    distribution.version,
    distribution.codename === null ? null : `(${distribution.codename})`,
  ]
    .filter((part) => part !== null)
    .join(" ");
  return (
    <SystemCard icon={TerminalIcon} title="App runtime" className={className}>
      <SystemCardSection>
        <StatGrid>
          <StatCell label="Name" value={runtime.name} />
          <StatCell label="Version" value={runtime.version} />
        </StatGrid>
      </SystemCardSection>
      <SystemCardSection icon={MonitorCogIcon} title="Operating system">
        <StatGrid>
          <StatCell
            label="Distribution"
            value={distribution.name}
            wide={release === ""}
          />
          {release !== "" && <StatCell label="Release" value={release} />}
          <StatCell label="Kernel" value={os.kernel} />
          <StatCell label="Architecture" value={os.arch} />
        </StatGrid>
      </SystemCardSection>
      <SystemCardSection icon={ClockIcon} title="Uptime">
        <StatGrid>
          <StatCell label="App started" value={formatAgo(os.processUptime)} />
          <StatCell
            label="System booted"
            value={formatAgo(os.systemUptime)}
            hint="In a container, the host or VM boot"
          />
        </StatGrid>
      </SystemCardSection>
    </SystemCard>
  );
};

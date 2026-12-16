import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@examples/base-ui/components/ui/card";
import { InfoIcon, MemoryStickIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import prettyBytes from "pretty-bytes";
import type { FC, ReactNode } from "react";

import { cn } from "@/components/utils.ts";

/** The building blocks of the system info cards, so they all look the same */

/** As many card columns as fit (3 on a laptop), each 22 to 28rem wide, one below that */
export const systemCardGridClassName =
  "grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),28rem))] items-start gap-4";

export const SystemCard: FC<{
  icon: LucideIcon;
  title: string;
  /** Next to the title, e.g. a count or a badge */
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}> = ({ icon: Icon, title, aside, children, className }) => (
  <Card className={cn("w-full max-w-md", className)}>
    <CardHeader className="border-be pbe-(--card-spacing)">
      <CardTitle className="flex items-center gap-2">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-sm font-semibold">{title}</span>
        {aside !== undefined && <span className="ms-auto">{aside}</span>}
      </CardTitle>
    </CardHeader>
    <CardContent className="flex flex-col gap-5">{children}</CardContent>
  </Card>
);

export const SystemCardSection: FC<{
  icon?: LucideIcon;
  /** Without one, the section continues the card header */
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}> = ({ icon: Icon, title, children, className }) => (
  <section
    className={cn(
      "flex flex-col gap-2 not-first:border-bs not-first:pbs-5",
      className
    )}
  >
    {title !== undefined && (
      <SectionHeading icon={Icon}>{title}</SectionHeading>
    )}
    {children}
  </section>
);

export const SectionHeading: FC<{
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
}> = ({ icon: Icon, children, className }) => (
  <div className={cn("flex items-center gap-1.5", className)}>
    {Icon !== undefined && (
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
    )}
    <span className="text-xs font-medium text-foreground">{children}</span>
  </div>
);

export const StatGrid: FC<{
  columns?: 2 | 3;
  children: ReactNode;
}> = ({ columns = 2, children }) => (
  <dl
    className={cn("grid gap-2", columns === 2 ? "grid-cols-2" : "grid-cols-3")}
  >
    {children}
  </dl>
);

export const StatCell: FC<{
  label: string;
  value: string;
  /** Shown on hover */
  hint?: string;
  /** An info icon next to the label: the hint is worth reading */
  showHintIcon?: boolean;
  /** Whole row of the grid */
  wide?: boolean;
  /** Long text: wrap instead of cutting it */
  wrap?: boolean;
  valueClassName?: string;
}> = ({
  label,
  value,
  hint,
  showHintIcon = false,
  wide = false,
  wrap = false,
  valueClassName,
}) => (
  <div
    className={cn(
      "flex min-w-0 flex-col gap-0.5 rounded-lg bg-muted/40 px-3 py-2",
      wide && "col-span-full"
    )}
    title={hint}
  >
    <dt className="flex items-center gap-1 text-xs text-muted-foreground">
      {label}
      {showHintIcon && hint !== undefined && (
        <InfoIcon aria-hidden className="size-3 shrink-0" />
      )}
    </dt>
    <dd
      className={cn(
        "font-mono text-sm font-medium tabular-nums",
        wrap ? "wrap-break-word" : "truncate",
        valueClassName
      )}
      title={wrap ? undefined : value}
    >
      {value}
    </dd>
  </div>
);

export type UsageLevel = "normal" | "high" | "critical";

export const getUsageLevel = (pct: number): UsageLevel => {
  if (pct >= 90) {
    return "critical";
  }
  if (pct >= 70) {
    return "high";
  }
  return "normal";
};

export const USAGE_TEXT_CLASS_NAMES = {
  normal: "text-emerald-600 dark:text-emerald-400",
  high: "text-amber-600 dark:text-amber-400",
  critical: "text-destructive",
} as const satisfies Record<UsageLevel, string>;

const USAGE_BAR_CLASS_NAMES = {
  normal: "bg-emerald-500",
  high: "bg-amber-500",
  critical: "bg-destructive",
} as const satisfies Record<UsageLevel, string>;

const PRESSURE_LABELS = {
  normal: "Normal",
  high: "High",
  critical: "Critical",
} as const satisfies Record<UsageLevel, string>;

/** The machine memory: its pressure and the used / free / total meter */
export const MemorySection: FC<{
  freeMemory: number;
  totalMemory: number;
  /** The bar only, without the used / free / total figures */
  compact?: boolean;
}> = ({ freeMemory, totalMemory, compact = false }) => {
  const usedMemory = totalMemory - freeMemory;
  const level = getUsageLevel(
    totalMemory > 0 ? (usedMemory / totalMemory) * 100 : 0
  );
  return (
    <SystemCardSection
      icon={MemoryStickIcon}
      title={
        <>
          Memory
          <span
            className={cn("ms-1.5 font-normal", USAGE_TEXT_CLASS_NAMES[level])}
          >
            · {PRESSURE_LABELS[level]} pressure
          </span>
        </>
      }
    >
      <UsageMeter
        usedBytes={usedMemory}
        totalBytes={totalMemory}
        showFigures={!compact}
      />
    </SystemCardSection>
  );
};

/** Used of total as a coloured bar, with the used / free / total figures */
export const UsageMeter: FC<{
  usedBytes: number;
  totalBytes: number;
  /** The used / free / total cells under the bar */
  showFigures?: boolean;
}> = ({ usedBytes, totalBytes, showFigures = true }) => {
  const pct = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;
  const level = getUsageLevel(pct);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">
            {prettyBytes(usedBytes, { binary: true })} used of{" "}
            {prettyBytes(totalBytes, { binary: true })}
          </span>
          <span
            className={cn(
              "font-medium tabular-nums",
              USAGE_TEXT_CLASS_NAMES[level]
            )}
          >
            {pct}%
          </span>
        </div>
        <div
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a styled bar: <meter> can't be themed consistently across browsers
          role="meter"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${pct}% used`}
          className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            className={cn(
              "h-full rounded-full transition-[width]",
              USAGE_BAR_CLASS_NAMES[level]
            )}
            style={{ width: `${Math.min(pct, 100)}%` }}
          />
        </div>
      </div>
      {showFigures && (
        <StatGrid columns={3}>
          <StatCell
            label="Used"
            value={prettyBytes(usedBytes, { binary: true })}
            valueClassName={
              level === "normal" ? undefined : USAGE_TEXT_CLASS_NAMES[level]
            }
          />
          <StatCell
            label="Free"
            value={prettyBytes(totalBytes - usedBytes, { binary: true })}
          />
          <StatCell
            label="Total"
            value={prettyBytes(totalBytes, { binary: true })}
          />
        </StatGrid>
      )}
    </div>
  );
};

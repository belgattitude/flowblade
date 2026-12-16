"use client";

import {
  Tabs,
  TabsList,
  TabsTrigger,
} from "@examples/base-ui/components/ui/tabs";
import { DatabaseIcon, MergeIcon, ServerIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { FC, ReactNode } from "react";

import {
  pageTabsListClassName,
  pageTabsTriggerClassName,
} from "@/components/page/page-tabs.ts";

/** Each tab is a route, so it can be linked to and only loads its own data */
const TABS = [
  { href: "/admin/system/info", label: "System", icon: ServerIcon },
  { href: "/admin/system/info/duckdb", label: "DuckDB", icon: DatabaseIcon },
  {
    href: "/admin/system/info/cross-query",
    label: "CrossQuery",
    icon: MergeIcon,
  },
] as const;

interface Props {
  children: ReactNode;
}

export const SystemInfoLayout: FC<Props> = ({ children }) => {
  const pathname = usePathname();
  // The deepest tab the url is under, the system one by default
  const current =
    TABS.toReversed().find((tab) => pathname.startsWith(tab.href))?.href ??
    TABS[0].href;

  return (
    <Tabs value={current} className="flex flex-col gap-4">
      <TabsList className={pageTabsListClassName}>
        {TABS.map(({ href, label, icon: Icon }) => (
          <TabsTrigger
            key={href}
            value={href}
            nativeButton={false}
            render={<Link href={href} />}
            className={pageTabsTriggerClassName}
          >
            <Icon />
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {children}
    </Tabs>
  );
};

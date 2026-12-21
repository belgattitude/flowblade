import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

import { Logo } from "@/components/logo";

import { githubUrl } from "./shared";

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: <Logo />,
    },
    githubUrl,
    links: [
      { text: "Core", url: "/docs/core", active: "nested-url" },
      { text: "SQLDuck", url: "/docs/sqlduck", active: "nested-url" },
    ],
  };
}

import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";
import type { ComponentProps } from "react";

import { ConnectionManagerPlayer } from "./connection-manager/player";
import { CrossQueryPlayer } from "./cross-query/player";
import {
  BenchChart,
  ZodToTable,
  CoreArchitecture,
  BeforeAfter,
  QResultAnatomy,
  ErrorCodes,
  MethodGrid,
  MetaShape,
  TransactionLifecycle,
  SavepointTimeline,
  ImplementSplit,
  CacheTimeline,
  ExportFlow,
  ManagersMap,
  SqlduckOverview,
  SqlTagOverview,
  StrategyCards,
} from "./diagrams";
import { LoaderPlayer } from "./loader/player";

const DefaultImage = defaultMdxComponents.img;

const toIntegerSize = (size: number | string | undefined) => {
  const value = Number(size);
  return size === undefined || Number.isNaN(value) ? size : Math.round(value);
};

/**
 * Fumadocs reads the intrinsic size of remote images, which can be fractional for
 * SVG (e.g. shields.io badges), while next/image only accepts integers.
 */
function MdxImage({ width, height, ...props }: ComponentProps<typeof DefaultImage>) {
  return (
    <DefaultImage {...props} width={toIntegerSize(width)} height={toIntegerSize(height)} />
  );
}

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    img: MdxImage,
    Accordion,
    Accordions,
    BenchChart,
    ZodToTable,
    ConnectionManagerPlayer,
    CoreArchitecture,
    BeforeAfter,
    QResultAnatomy,
    ErrorCodes,
    MethodGrid,
    MetaShape,
    TransactionLifecycle,
    SavepointTimeline,
    ImplementSplit,
    CacheTimeline,
    CrossQueryPlayer,
    ExportFlow,
    LoaderPlayer,
    ManagersMap,
    SqlduckOverview,
    SqlTagOverview,
    StrategyCards,
    Step,
    Steps,
    Tab,
    Tabs,
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}

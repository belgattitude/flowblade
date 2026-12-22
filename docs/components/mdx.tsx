import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";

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
  CrossQueryFlow,
  ExportFlow,
  ManagersMap,
  SqlduckOverview,
  StrategyCards,
} from "./diagrams";
import { LoadSteps } from "./load-steps";

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    Accordion,
    Accordions,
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
    CrossQueryFlow,
    ExportFlow,
    LoadSteps,
    ManagersMap,
    SqlduckOverview,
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

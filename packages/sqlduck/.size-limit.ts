import { createSizeLimitConfig } from "@flowblade/dx";

// Not bundled: node builtins (AsyncLocalStorage of the connection lock, fs...)
// and the peer dependencies (native duckdb bindings, kysely)
const ignore = [
  "node:async_hooks",
  "node:crypto",
  "node:fs",
  "node:path",
  "node:timers/promises",
  "node:v8",
  "@duckdb/node-api",
  "kysely",
];

const config = createSizeLimitConfig(
  [
    {
      name: "Import * (ESM)",
      path: ["dist/index.mjs"],
      import: "*",
      ignore,
      limit: "60Kb",
    },
    {
      name: "Only { DuckDatabaseManager } (ESM)",
      path: ["dist/index.mjs"],
      import: "{ DuckDatabaseManager }",
      ignore,
      limit: "50Kb",
    },
    {
      name: "cross-query: Import * (ESM)",
      path: ["dist/cross-query/index.mjs"],
      import: "*",
      ignore,
      limit: "61Kb",
    },
    {
      name: "cross-query: Only { CrossQuery } (ESM)",
      path: ["dist/cross-query/index.mjs"],
      import: "{ CrossQuery }",
      ignore,
      limit: "60Kb",
    },
  ],
  { browserslist: false }
);

export default config;

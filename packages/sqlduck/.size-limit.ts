import { createSizeLimitConfig } from "@flowblade/dx";

// Not bundled: node builtins (AsyncLocalStorage of the connection lock, fs...)
// and the peer dependencies (native duckdb bindings, kysely)
const ignore = [
  "node:async_hooks",
  "node:crypto",
  "node:fs",
  "node:path",
  "node:timers",
  "node:v8",
  "@duckdb/node-api",
  "kysely",
];

const config = createSizeLimitConfig({
  platform: "node",
  checks: [
    {
      name: "Import * (ESM)",
      path: ["dist/index.mjs"],
      import: "*",
      ignore,
      limit: "146.5 kB",
    },
    {
      name: "Only { DuckDatabaseManager } (ESM)",
      path: ["dist/index.mjs"],
      import: "{ DuckDatabaseManager }",
      ignore,
      limit: "130.5 kB",
    },
    {
      name: "cross-query: Import * (ESM)",
      path: ["dist/cross-query/index.mjs"],
      import: "*",
      ignore,
      limit: "251 kB",
    },
    {
      name: "cross-query: Only { CrossQuery } (ESM)",
      path: ["dist/cross-query/index.mjs"],
      import: "{ CrossQuery }",
      ignore,
      limit: "248.5 kB",
    },
  ],
});

export default config;

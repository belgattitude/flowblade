import { createSizeLimitConfig } from "@flowblade/dx";

// node builtin (AsyncLocalStorage of the connection lock)
const ignore = ["node:async_hooks"];

const config = createSizeLimitConfig({
  platform: "node",
  checks: [
    {
      name: "Import * (ESM)",
      path: ["dist/index.mjs"],
      import: "*",
      ignore,
      limit: "87 kB",
    },
    {
      name: "connection-manager: Import * (ESM)",
      path: ["dist/connection-manager.mjs"],
      import: "*",
      ignore,
      limit: "17 kB",
    },
  ],
});

export default config;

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
      limit: "86 kB",
    },
    {
      name: "connection: Import * (ESM)",
      path: ["dist/connection/index.mjs"],
      import: "*",
      ignore,
      limit: "21 kB",
    },
  ],
});

export default config;

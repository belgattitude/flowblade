import { createSizeLimitConfig } from "@flowblade/dx";

const config = createSizeLimitConfig({
  platform: "node",
  checks: [
    {
      name: "Import * (ESM)",
      path: ["dist/index.mjs"],
      import: "*",
      // node builtin (AsyncLocalStorage of the connection lock)
      ignore: ["node:async_hooks"],
      limit: "101.5 kB",
    },
  ],
});

export default config;

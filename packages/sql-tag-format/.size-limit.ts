import { createSizeLimitConfig } from "@flowblade/dx";

const config = createSizeLimitConfig({
  platform: "neutral",
  checks: [
    {
      name: "Import * (ESM)",
      path: ["dist/index.js"],
      import: "*",
      limit: { compressed: "62.13 kB", uncompressed: "270 kB" },
    },
    {
      name: "Only { SqlFormatter } (ESM)",
      path: ["dist/index.js"],
      import: "{ SqlFormatter }",
      limit: { compressed: "62.16 kB", uncompressed: "270 kB" },
    },
  ],
});

export default config;

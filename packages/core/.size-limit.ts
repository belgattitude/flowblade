import { createSizeLimitConfig } from "@flowblade/dx";

const config = createSizeLimitConfig({
  platform: "neutral",
  checks: [
    {
      name: "Import * (ESM)",
      path: ["dist/index.js"],
      import: "*",
      limit: { compressed: "7 kB", uncompressed: "25.5 kB" },
    },
    {
      name: "Import { QResult } (ESM)",
      path: ["dist/index.js"],
      import: "{ QResult }",
      limit: { compressed: "4.4 kB", uncompressed: "16.5 kB" },
    },
    {
      name: "Import * from '@flowblade/core/datasource' (ESM)",
      path: ["dist/datasource.js"],
      import: "*",
      limit: { compressed: "12.8 kB", uncompressed: "44.5 kB" },
    },
  ],
});

export default config;

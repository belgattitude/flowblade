import { createSizeLimitConfig } from "@flowblade/dx";

const config = createSizeLimitConfig({
  platform: "neutral",
  checks: [
    {
      name: "Import * (ESM)",
      path: ["dist/index.js"],
      import: "*",
      limit: { compressed: "23.2 kB", uncompressed: "88 kB" },
    },
  ],
});

export default config;

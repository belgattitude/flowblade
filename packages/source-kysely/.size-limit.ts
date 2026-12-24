import { createSizeLimitConfig } from "@flowblade/dx";

const config = createSizeLimitConfig({
  platform: "neutral",
  checks: [
    {
      name: "Import * (ESM)",
      path: ["dist/index.js"],
      import: "*",
      limit: { compressed: "24.6 kB", uncompressed: "92.5 kB" },
    },
  ],
});

export default config;

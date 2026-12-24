import { createSizeLimitConfig } from "@flowblade/dx";

const config = createSizeLimitConfig({
  platform: "node",
  checks: [
    {
      name: "Import * (ESM)",
      path: ["dist/index.mjs"],
      import: "*",
      limit: "53 kB",
    },
  ],
});

export default config;

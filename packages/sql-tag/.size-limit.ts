import { createSizeLimitConfig } from "@flowblade/dx";

const config = createSizeLimitConfig(
  [
    {
      name: "Import * (ESM)",
      path: ["dist/index.js"],
      import: "*",
      limit: "1750 B",
    },
    {
      name: "Only { sql } (ESM)",
      path: ["dist/index.js"],
      import: "{ sql }",
      limit: "1700 B",
    },
  ],
  { browserslist: true }
);

export default config;

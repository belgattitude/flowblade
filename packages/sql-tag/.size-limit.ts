import { createSizeLimitConfig } from "@flowblade/dx";

const config = createSizeLimitConfig(
  [
    {
      name: "Import * (ESM)",
      path: ["dist/index.js"],
      import: "*",
      limit: "820 B",
    },
    {
      name: "Only { sql } (ESM)",
      path: ["dist/index.js"],
      import: "{ sql }",
      limit: "700 B",
    },
  ],
  { browserslist: true }
);

export default config;

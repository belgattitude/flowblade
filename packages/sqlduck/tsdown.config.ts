import { tsdownDefaultConfig } from "@flowblade/dx";
import { defineConfig } from "@flowblade/dx/tsdown";

export default defineConfig({
  ...tsdownDefaultConfig,
  entry: [
    "./src/index.ts",
    "./src/loader/index.ts",
    "./src/export/index.ts",
    "./src/filesystem/index.ts",
    "./src/validation/zod/index.ts",
    "./src/validation/valibot/index.ts",
    "./src/integrations/kysely/index.ts",
    "./src/cross-database/index.ts",
  ],
  platform: "node",
});

import { defineConfig, mergeConfig } from "@flowblade/dx/vitest";

import { sharedConfig } from "./vitest.shared.ts";

export default mergeConfig(
  sharedConfig,
  defineConfig({
    test: {
      // Run by Bun (`test-unit-bun`), on SQLite in memory
      include: ["./src/**/*.test.ts"],
    },
  })
);

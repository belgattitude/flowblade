import { defineConfig, mergeConfig } from "@flowblade/dx/vitest";

import { sharedConfig } from "./vitest.shared.ts";

export default mergeConfig(
  sharedConfig,
  defineConfig({
    test: {
      // Unit tests use a fake session, no Databricks workspace is required
      include: ["./src/**/*.test.ts"],
      globalSetup: "./vitest.setup.ts",
      coverage: {
        reporter: ["clover"],
      },
    },
  })
);

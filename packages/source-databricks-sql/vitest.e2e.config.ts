import { defineConfig, mergeConfig } from "@flowblade/dx/vitest";

import { sharedConfig } from "./vitest.shared.ts";

export default mergeConfig(
  sharedConfig,
  defineConfig({
    test: {
      // Skipped unless DATABRICKS_HOST, DATABRICKS_HTTP_PATH and
      // DATABRICKS_TOKEN are set, see env.test
      include: ["./tests/e2e/**/*.test.ts"],
      testTimeout: 60_000,
      hookTimeout: 60_000,
    },
  })
);

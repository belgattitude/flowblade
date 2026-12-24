import { defineConfig, mergeConfig } from "@flowblade/dx/vitest";

import { sharedConfig } from "./vitest.shared.ts";

export default mergeConfig(
  sharedConfig,
  defineConfig({
    test: {
      // Run by Bun (`test-e2e-bun`)
      include: ["./tests/e2e/**/*.test.ts"],
      // Starts one Postgres container shared by all the test files
      globalSetup: ["./tests/e2e/global-setup.ts"],
      testTimeout: 15_000,
    },
  })
);

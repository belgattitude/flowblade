import { defineConfig, mergeConfig } from "@flowblade/dx/vitest";

import unitConfig from "./vitest.config.ts";

/**
 * The unit tests on Kysely 0.28, the oldest version of the peer dependency
 * range: it ignores the abort signals, for example.
 */
export default mergeConfig(
  unitConfig,
  defineConfig({
    resolve: { alias: { kysely: "kysely-0-28" } },
  })
);

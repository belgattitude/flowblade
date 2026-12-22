import { tsdownBrowserConfig } from "@flowblade/dx";
import { defineConfig } from "@flowblade/dx/tsdown";

import pkg from "./package.json" with { type: "json" };

export default defineConfig({
  ...tsdownBrowserConfig,
  // shown when a fragment of an incompatible version is used (src/fragment.ts)
  define: { __FLOWBLADE_SQL_TAG_VERSION__: JSON.stringify(pkg.version) },
});

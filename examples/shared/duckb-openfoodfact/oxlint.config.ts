import { oxlintDefaultConfig } from "@flowblade/dx";
import { defineConfig } from "@flowblade/dx/oxlint";

export default defineConfig({
  extends: [oxlintDefaultConfig],
  plugins: [],
  rules: {
    // the scripts run on node (tsx), which resolves a relative import with
    // its extension only: `./file.ts`, not `./file`
    "import/extensions": [
      "error",
      "always",
      { ignorePackages: true, checkTypeImports: true },
    ],
  },
});

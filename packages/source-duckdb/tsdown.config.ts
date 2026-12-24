import { tsdownDefaultConfig } from "@flowblade/dx";
import { defineConfig } from "@flowblade/dx/tsdown";

export default defineConfig({
  ...tsdownDefaultConfig,
  entry: ["./src/index.ts", "./src/connection-manager.ts"],
  platform: "node",
});

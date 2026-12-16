import { loadEnv } from "@flowblade/dx/vite";
import { createVitestConfig } from "@flowblade/dx/vitest";

export default createVitestConfig(
  {
    resolve: {
      tsconfigPaths: true,
      alias: {
        // server-only throws outside the "react-server" condition, use its no-op entry in tests
        "server-only": `${import.meta.dirname}/node_modules/server-only/empty.js`,
      },
    },
    test: {
      include: ["./src/**/*.test.{js,jsx,ts,tsx}"],
      globals: true,
      env: loadEnv("test", process.cwd(), ""),
      coverage: {
        reporter: ["clover"],
      },
      exclude: ["**/.next/**"],
    },
  },
  { react: true, testingLibrary: true }
);

import { createVitestConfig } from "@flowblade/dx/vitest";

export default createVitestConfig({
  test: {
    include: ["./tests/e2e/**/*.e2e.test.ts"],
    globals: true,
    environment: "node",
    // starts a postgres container
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});

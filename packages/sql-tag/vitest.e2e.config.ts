import { createVitestConfig } from "@flowblade/dx/vitest";

/**
 * Each of these databases runs in its own container (testcontainers)
 */
const containers = ["mysql", "mariadb", "oracle", "sqlserver"];

export default createVitestConfig({
  test: {
    globals: true,
    // Inline projects inherit the options above
    projects: [
      {
        test: {
          name: "e2e",
          include: ["./e2e/*.test.ts"],
        },
      },
      ...containers.map((name) => {
        return {
          test: {
            name: `e2e-${name}`,
            include: [`./e2e/${name}/**/*.test.ts`],
            globalSetup: [`./e2e/${name}/global-setup.ts`],
            testTimeout: 10_000,
            hookTimeout: 30_000,
          },
        };
      }),
    ],
  },
});

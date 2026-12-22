import { createVitestConfig } from "@flowblade/dx/vitest";

/**
 * Each of these databases runs in its own container (testcontainers)
 */
const containers = ["mysql", "mariadb", "oracle", "sqlserver"];

/**
 * Not tested on CI by default, their images are slow to download. MariaDB
 * still covers the mysql dialect. Set E2E_ALL_DATABASES=true to test them.
 */
const skippedOnCi = new Set(["mysql", "oracle"]);

const isTruthy = (value: string | undefined): boolean =>
  value !== undefined && !["", "0", "false"].includes(value);

const enabledContainers =
  isTruthy(process.env.CI) && !isTruthy(process.env.E2E_ALL_DATABASES)
    ? containers.filter((name) => !skippedOnCi.has(name))
    : containers;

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
      ...enabledContainers.map((name) => {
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

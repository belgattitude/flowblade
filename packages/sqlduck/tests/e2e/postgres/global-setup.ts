import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";

const postgresImage = "postgres:17-alpine";

/**
 * Start a single postgres container for all postgres e2e test files and share
 * its connection info through `inject("postgres")`.
 */
export default async function setup(project: TestProject) {
  const container = await new PostgreSqlContainer(postgresImage).start();
  project.provide("postgres", {
    connectionString: container.getConnectionUri(),
  });

  return async () => {
    await container.stop();
  };
}

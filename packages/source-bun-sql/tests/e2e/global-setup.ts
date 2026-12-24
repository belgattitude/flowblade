import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  interface ProvidedContext {
    postgresUrl: string;
  }
}

/**
 * Start a Postgres container for the e2e tests, its url is shared through
 * `inject("postgresUrl")`.
 */
export default async function setup(project: TestProject) {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    "postgres:17-alpine"
  ).start();
  project.provide("postgresUrl", container.getConnectionUri());

  return async () => {
    await container.stop();
  };
}

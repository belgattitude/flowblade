import { MySqlContainer } from "@testcontainers/mysql";
import type { TestProject } from "vitest/node";

import "../utils/connection-info";

const image = "mysql:8.4";

/**
 * Start a container for the mysql e2e tests, and share its connection info
 * through `inject("mysql")`.
 */
export default async function setup(project: TestProject) {
  const container = await new MySqlContainer(image).start();
  project.provide("mysql", {
    host: container.getHost(),
    port: container.getPort(),
    database: container.getDatabase(),
    username: container.getUsername(),
    password: container.getUserPassword(),
  });

  return async () => {
    await container.stop();
  };
}

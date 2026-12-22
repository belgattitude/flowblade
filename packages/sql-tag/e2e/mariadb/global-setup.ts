import { MariaDbContainer } from "@testcontainers/mariadb";
import type { TestProject } from "vitest/node";

import "../utils/connection-info";

const image = "mariadb:11.8";

/**
 * Start a container for the mariadb e2e tests, and share its connection info
 * through `inject("mariadb")`.
 */
export default async function setup(project: TestProject) {
  const container = await new MariaDbContainer(image).start();
  project.provide("mariadb", {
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

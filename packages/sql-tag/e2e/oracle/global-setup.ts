import { OracleDbContainer } from "@testcontainers/oraclefree";
import type { TestProject } from "vitest/node";

import "../utils/connection-info";

const image = "gvenzl/oracle-free:23-slim-faststart";

/**
 * Start a container for the oracle e2e tests, and share its connection info
 * through `inject("oracle")`.
 */
export default async function setup(project: TestProject) {
  const container = await new OracleDbContainer(image).start();
  project.provide("oracle", {
    host: container.getHost(),
    port: container.getPort(),
    database: container.getDatabase(),
    username: container.getUsername(),
    password: container.getPassword(),
  });

  return async () => {
    await container.stop();
  };
}

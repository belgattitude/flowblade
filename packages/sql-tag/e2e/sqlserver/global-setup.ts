import { MSSQLServerContainer } from "@testcontainers/mssqlserver";
import type { TestProject } from "vitest/node";

import "../utils/connection-info";

const image = "mcr.microsoft.com/mssql/server:2025-CU10-GDR1-ubuntu-24.04";

/**
 * Start a container for the sqlserver e2e tests, and share its connection info
 * through `inject("sqlserver")`.
 */
export default async function setup(project: TestProject) {
  const container = await new MSSQLServerContainer(image)
    .acceptLicense()
    .start();
  project.provide("sqlserver", {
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

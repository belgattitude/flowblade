import { createConnection } from "mysql2/promise";
import type { ExecuteValues } from "mysql2/promise";

import type { ConnectionInfo } from "./connection-info";
import type { DialectConnection } from "./define-dialect-tests";

/**
 * Connect to MySQL or MariaDB.
 */
export const connectMysql = async ({
  host,
  port,
  database,
  username,
  password,
}: ConnectionInfo): Promise<DialectConnection> => {
  const connection = await createConnection({
    host,
    port,
    database,
    user: username,
    password,
    // Local container without tls
    allowPublicKeyRetrieval: true,
  });
  return {
    run: async (text, values) => {
      const [rows] = await connection.execute(text, values as ExecuteValues);
      return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
    },
    close: async () => await connection.end(),
  };
};

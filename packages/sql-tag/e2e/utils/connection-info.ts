/**
 * Serializable connection info, shared from a global setup to the test files
 * through vitest provide / inject.
 */
export type ConnectionInfo = {
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
};

declare module "vitest" {
  interface ProvidedContext {
    mysql: ConnectionInfo;
    mariadb: ConnectionInfo;
    oracle: ConnectionInfo;
    sqlserver: ConnectionInfo;
  }
}

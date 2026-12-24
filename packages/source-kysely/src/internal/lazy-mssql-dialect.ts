import {
  type DatabaseConnection,
  type Driver,
  MssqlDialect,
  type MssqlDialectConfig,
  MssqlDriver,
  type TransactionSettings,
} from "kysely";

type LoadConfig = () => Promise<MssqlDialectConfig>;

/**
 * No `releaseSavepoint()`, like the driver of Kysely: SQL Server doesn't have it.
 */
class LazyMssqlDriver implements Driver {
  readonly #loadConfig: LoadConfig;
  #driver: Required<Omit<Driver, "releaseSavepoint">> | undefined;

  constructor(loadConfig: LoadConfig) {
    this.#loadConfig = loadConfig;
  }

  async init(): Promise<void> {
    const driver = new MssqlDriver(await this.#loadConfig());
    await driver.init();
    this.#driver = driver;
  }

  async acquireConnection(): Promise<DatabaseConnection> {
    return await this.#getDriver().acquireConnection();
  }

  async beginTransaction(
    connection: DatabaseConnection,
    settings: TransactionSettings
  ): Promise<void> {
    await this.#getDriver().beginTransaction(connection, settings);
  }

  async commitTransaction(connection: DatabaseConnection): Promise<void> {
    await this.#getDriver().commitTransaction(connection);
  }

  async rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    await this.#getDriver().rollbackTransaction(connection);
  }

  async savepoint(
    ...args: Parameters<NonNullable<Driver["savepoint"]>>
  ): Promise<void> {
    await this.#getDriver().savepoint(...args);
  }

  async rollbackToSavepoint(
    ...args: Parameters<NonNullable<Driver["rollbackToSavepoint"]>>
  ): Promise<void> {
    await this.#getDriver().rollbackToSavepoint(...args);
  }

  async releaseConnection(connection: DatabaseConnection): Promise<void> {
    await this.#getDriver().releaseConnection(connection);
  }

  async destroy(): Promise<void> {
    await this.#driver?.destroy();
  }

  readonly #getDriver = () => {
    if (this.#driver === undefined) {
      throw new Error("The driver of SQL Server isn't initialized");
    }
    return this.#driver;
  };
}

/**
 * The SQL Server dialect of Kysely, with a config loaded when it connects for the
 * first time. Kysely waits for the `init()` of the driver before the first query,
 * and calls it again when it failed.
 */
export class LazyMssqlDialect extends MssqlDialect {
  readonly #loadConfig: LoadConfig;

  constructor(loadConfig: LoadConfig) {
    // only read by the createDriver() replaced below
    super({} as MssqlDialectConfig);
    this.#loadConfig = loadConfig;
  }

  override createDriver(): Driver {
    return new LazyMssqlDriver(this.#loadConfig);
  }
}

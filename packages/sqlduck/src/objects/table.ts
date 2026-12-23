import { quoteIdentifier } from "../utils/quote-value.ts";
import { isDuckdbValidIdentifier } from "../validation/core/is-duckdb-valid-identifier.ts";

/**
 * Fully qualified table information
 */
type FQTable = {
  name: string;
  schema?: string;
  database?: string;
  /**
   * Quote the names that need it in `getFullName()`, ie: a database named
   * `my-db`.
   * @default false
   */
  quoted?: boolean;
};

/** Ie: `my-db`, or `order` (the reserved keywords are in upper case). */
const quoteIfNeeded = (name: string): string =>
  isDuckdbValidIdentifier(name.toUpperCase()) ? name : quoteIdentifier(name);

export class Table {
  readonly #fqTable: Readonly<FQTable>;

  get tableName(): string {
    return this.#fqTable.name;
  }
  get schemaName(): string | undefined {
    return this.#fqTable.schema;
  }
  get databaseName(): string | undefined {
    return this.#fqTable.database;
  }

  constructor(fqTableOrName: FQTable | string) {
    this.#fqTable =
      typeof fqTableOrName === "string"
        ? { name: fqTableOrName }
        : fqTableOrName;
  }

  /**
   * Return fully qualified table name by concatenating
   * database, schema and table with a 'dot' separator.
   */
  getFullName = (options?: {
    defaultDatabase?: string;
    defaultSchema?: string;
  }) => {
    const { defaultDatabase, defaultSchema } = options ?? {};
    const {
      name,
      database = defaultDatabase,
      schema = defaultSchema,
      quoted = false,
    } = this.#fqTable;
    const parts = [database, schema, name].filter(Boolean) as string[];
    return parts.map((part) => (quoted ? quoteIfNeeded(part) : part)).join(".");
  };
  withDatabase = (database: string) =>
    new Table({
      ...this.#fqTable,
      database,
    });
  withSchema = (schema: string) =>
    new Table({
      ...this.#fqTable,
      schema,
    });
}

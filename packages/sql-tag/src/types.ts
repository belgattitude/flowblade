/**
 * Database the SQL is rendered for: it selects the placeholders and the
 * quoting of the identifiers, the SQL itself isn't checked.
 */
export type SqlDialect =
  | "databricks"
  | "duckdb"
  | "mysql"
  | "oracle"
  | "postgres"
  | "snowflake"
  | "sqlite"
  | "sqlserver";

export type CompileOptions = {
  dialect: SqlDialect;
};

export type CompiledSql = {
  /** The SQL, with the placeholders of the dialect. */
  readonly sql: string;
  /** The parameters, in the order of the placeholders. */
  readonly values: unknown[];
};

/**
 * Sort chosen by a user, see `sql.orderBy`. `K` are the allowed columns.
 */
export type SortItem<K extends string = string> = {
  by: K;
  /** Default to asc. */
  direction?: "asc" | "desc" | undefined;
};

/**
 * Text searched by `sql.like`: exactly one of `contains`, `startsWith` or
 * `endsWith`.
 */
export type LikeOptions = (
  | { contains: string; startsWith?: never; endsWith?: never }
  | { startsWith: string; contains?: never; endsWith?: never }
  | { endsWith: string; contains?: never; startsWith?: never }
) & {
  /** Use ILIKE, if the database has it. Default to false. */
  ignoreCase?: boolean;
};

/**
 * A SQL query, or a fragment of a query. `T` is the type of the result, given
 * by the caller (`sql<Row>`): it isn't checked against the database.
 */
export type SqlTag<T> = {
  /**
   * SQL with `?` placeholders.
   *
   * @throws {Error} If the query contains an identifier, use `compile()`.
   */
  readonly sql: string;
  /**
   * SQL with `$1` placeholders.
   *
   * @throws {Error} If the query contains an identifier, use `compile()`.
   */
  readonly text: string;
  /**
   * SQL with `:1` placeholders.
   *
   * @throws {Error} If the query contains an identifier, use `compile()`.
   */
  readonly statement: string;
  /** The parameters, in the order of the placeholders. */
  readonly values: unknown[];
  /**
   * Render the query for a dialect.
   *
   * @example
   * ```typescript
   * const query = sql`SELECT * FROM ${sql.identifier("users")} WHERE id = ${1}`;
   *
   * query.compile({ dialect: "duckdb" });
   * // { sql: 'SELECT * FROM "users" WHERE id = $1', values: [1] }
   * ```
   *
   * @throws {TypeError} If the dialect isn't supported.
   * @throws {Error} If `sql.like` ignores the case with Oracle.
   */
  readonly compile: (options: CompileOptions) => CompiledSql;
  /** Type of the result, never set. */
  readonly _columns: T;
};

import {
  appendValue,
  createFragment,
  getFragmentParts,
  type SqlPart,
} from "./fragment";
import type { LikeOptions, SortItem, SqlTag } from "./types";

type Filter = SqlTag<unknown> | false | null | undefined;

/** Values and fragments with a separator: every list is written by it. */
const appendList = (
  parts: SqlPart[],
  values: readonly unknown[],
  separator: string,
  prefix = "",
  suffix = ""
): SqlPart[] => {
  parts.push(prefix);
  for (const [i, value] of values.entries()) {
    if (i > 0) {
      parts.push(separator);
    }
    appendValue(parts, value);
  }
  parts.push(suffix);
  return parts;
};

const joinValues = (
  values: readonly unknown[],
  separator: string,
  prefix?: string,
  suffix?: string
): SqlTag<unknown> =>
  createFragment(appendList([], values, separator, prefix, suffix));

/**
 * @throws {TypeError} If the value isn't a fragment.
 */
const getRequiredParts = (
  value: unknown,
  message: string
): readonly SqlPart[] => {
  const parts = getFragmentParts(value);
  if (parts === null) {
    throw new TypeError(message);
  }
  return parts;
};

/** Keyword and items separated by commas, or nothing without item. */
const createListClause = (
  keyword: string,
  items: readonly SqlTag<unknown>[]
): SqlTag<unknown> =>
  items.length === 0 ? emptyFragment : joinValues(items, ", ", keyword);

const sortDirections = { asc: " ASC", desc: " DESC" } as const;

/**
 * @throws {TypeError} If the column isn't allowed, or if the direction is unknown.
 */
const getSortParts = (
  { by, direction = "asc" }: SortItem,
  allowed: Readonly<Record<string, SqlTag<unknown>>>
): SqlTag<unknown> => {
  // hasOwn: `by` often comes from a request, ie: "constructor"
  if (typeof by !== "string" || !Object.hasOwn(allowed, by)) {
    throw new TypeError(
      "sql.orderBy: the column isn't one of the allowed ones"
    );
  }
  if (!Object.hasOwn(sortDirections, direction)) {
    throw new TypeError("sql.orderBy: the direction must be asc or desc");
  }
  const column = getRequiredParts(
    allowed[by],
    "sql.orderBy: an allowed column must be a sql fragment"
  );
  return createFragment([...column, sortDirections[direction]]);
};

/**
 * ORDER BY clause, or nothing without item.
 *
 * With one parameter, the items are fragments: `false`, `null`, `undefined`
 * and the empty ones are skipped. A string is rejected, the database would
 * sort by a constant.
 *
 * With two parameters, the sort is chosen by a user among allowed columns.
 *
 * @example
 * ```typescript
 * import { sql } from '@flowblade/sql-tag';
 *
 * sql`SELECT * FROM users ${sql.orderBy([sql`age DESC`, sql`name`])}`;
 * // ORDER BY age DESC, name
 *
 * sql`SELECT * FROM users ${sql.orderBy(
 *   [{ by: 'newest', direction: 'desc' }, { by: 'name' }],
 *   { name: sql`name`, newest: sql`created_at` }
 * )}`;
 * // ORDER BY created_at DESC, name ASC
 * ```
 *
 * @throws {TypeError} If an item isn't a sql fragment, or if a column or a direction isn't allowed.
 */
function orderBy(items: readonly Filter[]): SqlTag<unknown>;
function orderBy<const K extends string>(
  items: readonly SortItem<NoInfer<K>>[],
  allowed: Readonly<Record<K, SqlTag<unknown>>>
): SqlTag<unknown>;
function orderBy(
  items: readonly (Filter | SortItem)[],
  allowed?: Readonly<Record<string, SqlTag<unknown>>>
): SqlTag<unknown> {
  return createListClause(
    "ORDER BY ",
    allowed === undefined
      ? getFilters(items as readonly Filter[], "An item of sql.orderBy")
      : // flatMap: map would keep the holes of a sparse array
        (items as readonly SortItem[]).flatMap((item) => [
          getSortParts(item, allowed),
        ])
  );
}

const assertNotEmpty = (items: readonly unknown[], label: string): void => {
  if (items.length === 0) {
    throw new TypeError(`${label} can't be empty`);
  }
};

/**
 * Filters to combine: without the skipped ones, and the empty fragments (ie:
 * `sql.empty`) that would give `()`.
 */
/**
 * Condition on a list. The column is part of it: no list is empty for every
 * database, `IN ()` is often invalid and `NOT IN (NULL)` never matches.
 */
const createInCondition = (
  helper: "sql.in" | "sql.notIn",
  column: SqlTag<unknown>,
  values: readonly unknown[]
): SqlTag<unknown> => {
  const columnParts = getRequiredParts(
    column,
    `The column of ${helper} must be a sql fragment, ie: sql\`id\``
  );
  if (!Array.isArray(values)) {
    throw new TypeError(`The values of ${helper} must be an array`);
  }
  // includes: also finds the holes of a sparse array
  if (values.includes(null) || values.includes(undefined)) {
    throw new TypeError(
      `The values of ${helper} can't be null or undefined, use IS NULL`
    );
  }
  const isNegated = helper === "sql.notIn";
  return values.length === 0
    ? createFragment([isNegated ? "1 = 1" : "1 = 0"])
    : createFragment(
        appendList(
          [...columnParts],
          values,
          ", ",
          isNegated ? " NOT IN (" : " IN (",
          ")"
        )
      );
};

const getFilters = (
  filters: readonly Filter[],
  label = "A filter"
): SqlTag<unknown>[] => {
  const kept: SqlTag<unknown>[] = [];
  for (const filter of filters) {
    if (filter === false || filter === null || filter === undefined) {
      continue;
    }
    const parts = getRequiredParts(
      filter,
      `${label} must be a sql fragment, false, null or undefined`
    );
    if (parts.some((part) => typeof part !== "string" || part.trim() !== "")) {
      kept.push(filter);
    }
  }
  return kept;
};

/**
 * `((a) AND (b))`: each filter is parenthesized, and the group too as it can
 * be followed or preceded by another operator.
 */
const combineFilters = (
  filters: readonly SqlTag<unknown>[],
  operator: "AND" | "OR",
  prefix = ""
): SqlTag<unknown> => {
  const isGroup = filters.length > 1;
  return joinValues(
    filters,
    `) ${operator} (`,
    prefix + (isGroup ? "((" : "("),
    isGroup ? "))" : ")"
  );
};

/**
 * Value of a column. Own properties only, a column named `constructor` isn't
 * the one of `Object.prototype`.
 */
const getColumnValue = (row: object, column: string): unknown => {
  const value = Object.hasOwn(row, column)
    ? (row as Record<string, unknown>)[column]
    : undefined;
  if (value === undefined) {
    throw new TypeError(
      `The value of the column '${column}' is undefined, use null for a SQL NULL`
    );
  }
  return value;
};

/** One to three levels, ie: `table`, `schema.table` or `database.schema.table`. */
type IdentifierNames =
  | readonly [name: string]
  | readonly [parent: string, name: string]
  | readonly [root: string, parent: string, name: string];

const maxIdentifierLevels = 3;

const identifier = (
  ...args: IdentifierNames | readonly [names: readonly string[]]
): SqlTag<unknown> => {
  const [first] = args;
  // A copy: the query must not change with the array of the caller
  const names: readonly unknown[] = [
    ...(args.length === 1 && Array.isArray(first) ? first : args),
  ];
  // An array has any length, and the types don't protect a JavaScript caller
  if (names.length === 0 || names.length > maxIdentifierLevels) {
    throw new TypeError(
      `An identifier must have 1 to ${maxIdentifierLevels} parts, but got ${names.length}`
    );
  }
  for (const name of names) {
    if (typeof name !== "string" || name === "" || name.includes("\0")) {
      throw new TypeError(
        "The parts of an identifier must be non-empty strings without NUL character"
      );
    }
  }
  return createFragment([{ identifier: names as readonly string[] }]);
};

const emptyFragment = createFragment<null>([]);

/**
 * Tagged Sql template literal function.
 *
 * @example
 * ```typescript
 * import { sql } from '@flowblade/sql-tag';
 *
 * const params = {
 *   ids: [1, 2, 3]
 * }
 *
 * const query = sql<{ id: number }>`
 *       SELECT id
 *       FROM products
 *       WHERE id IN (${sql.join(params.ids)})
 *     `;
 *
 * query.sql;       // 'SELECT id FROM products WHERE id IN (?, ?, ?)'
 * query.text;      // 'SELECT id FROM products WHERE id IN ($1, $2, $3)'
 * query.statement; // 'SELECT id FROM products WHERE id IN (:1, :2, :3)'
 * query.values;    // [1, 2, 3]
 * ```
 *
 * @throws {TypeError} If it isn't called as a template tag, or if a value is a
 *   function, a symbol or an array of fragments (use `sql.join`).
 */
export const sql = Object.assign(
  <T = unknown>(
    sqlFragments: TemplateStringsArray,
    ...parameters: unknown[]
  ): SqlTag<T[]> => {
    // `sql(text)` would use a value as SQL text
    if (
      !Array.isArray(sqlFragments) ||
      !Array.isArray(sqlFragments.raw) ||
      sqlFragments.length !== parameters.length + 1
    ) {
      throw new TypeError("sql must be called as a template tag: sql`...`");
    }
    const parts: SqlPart[] = [];
    for (const [i, text] of sqlFragments.entries()) {
      if (i > 0) {
        appendValue(parts, parameters[i - 1]);
      }
      if (text !== "") {
        parts.push(text);
      }
    }
    return createFragment(parts);
  },
  {
    /**
     * Placeholder value for an empty SQL string. Useful for conditionals and
     * equivalent to sql.raw("").
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * const excludeDeleted = true;
     *
     * const query = sql<{ id: number }>`
     *       SELECT id
     *       FROM products
     *       WHERE id < 1000
     *       ${excludeDeleted ? sql`AND deleted_at is not null` : sql.empty}
     *     `;
     * ```
     */
    get empty(): SqlTag<null> {
      return emptyFragment;
    },

    /**
     * Accepts an array of arrays, and returns the SQL with the values joined together in
     * a format useful for bulk inserts.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * const insert = sql`
     *    INSERT INTO product (name, price, stock, status)
     *    VALUES ${sql.bulk([
     *      ['Laptop', 999.99, 50, 'active'],
     *      ['Keyboard', 79.99, 100, 'active'],
     *    ])}
     *   `;
     *
     * const { text, sql, statement, values } = insert;
     *
     * insert.text;   //=> "INSERT INTO product (name, price, stock, status) VALUES ($1,$2,$3,$4),($5,$6,$7,$8)"
     * insert.sql;    //=> "INSERT INTO product (name, price, stock, status) VALUES (?,?,?,?),(?,?,?,?)"
     * insert.values; //=> ["Laptop", 999.99, 50, "active", "Keyboard", 79.99, 100, "active"]
     * ```
     *
     * @throws {TypeError} If `data` is empty, contains an empty row, or its
     *   rows have different lengths.
     */
    bulk<T = unknown>(
      data: readonly (readonly unknown[])[],
      separator = ",",
      prefix = "",
      suffix = ""
    ): SqlTag<T> {
      assertNotEmpty(data, "The rows of sql.bulk");
      const length = data[0]?.length ?? 0;
      assertNotEmpty(data[0] ?? [], "A row of sql.bulk");
      const parts: SqlPart[] = [prefix];
      for (const [i, row] of data.entries()) {
        if (row.length !== length) {
          throw new TypeError(
            `Expected the row ${i} of sql.bulk to have ${length} values, but got ${row.length}`
          );
        }
        appendList(parts, row, separator, i > 0 ? `${separator}(` : "(", ")");
      }
      parts.push(suffix);
      return createFragment(parts);
    },
    /**
     * Accepts a string and returns a TaggedSql instance, useful if you want some part of the SQL
     * to be dynamic.
     *
     * ⚠️ Do not forget to sanitize user input to raw to prevent SQL injection vulnerability.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * const validatedTableName = 'products';
     * const validatedParam = 1;
     *
     * const query = sql`
     *   SELECT * FROM ${sql.raw(validatedTableName)}
     *   WHERE id = ${sql.raw(validatedParam)}
     * `;
     * ```
     */
    raw<T = unknown>(sql: string | number): SqlTag<T> {
      return createFragment([String(sql)]);
    },

    /**
     * Number written in the SQL, for the places where the database refuses a
     * parameter. Elsewhere, interpolate the number: the query stays the same
     * for every value.
     *
     * A negative number is parenthesized, `5 --3` would start a comment.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * sql`SELECT price::DECIMAL(${sql.number(10)}, ${sql.number(2)}) FROM products`;
     * // SELECT price::DECIMAL(10, 2) FROM products
     * ```
     *
     * @throws {TypeError} If the value isn't a finite number or a bigint.
     */
    number(value: number | bigint): SqlTag<unknown> {
      if (typeof value !== "bigint" && !Number.isFinite(value)) {
        throw new TypeError("sql.number needs a finite number or a bigint");
      }
      return createFragment([value < 0 ? `(${value})` : String(value)]);
    },
    /**
     * Joins the array of values with an optional separator (default to ', ').
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * const ids = [1, 2, 3];
     * const tenant = 'acme';
     * const organization = 'acme';
     *
     * const query = sql<{ id: number }>`
     *       SELECT id
     *       FROM products
     *       WHERE id IN (${sql.join(ids)})
     *       AND ${sql.join([
     *         sql`tenant = ${tenant}`,
     *         sql`organization = ${organization}`
     *       ], ' AND ')}
     *     `;
     * ```
     *
     * @throws {TypeError} If `array` is empty.
     */
    join(
      array: readonly unknown[],
      separator = ", ",
      prefix = "",
      suffix = ""
    ): SqlTag<unknown> {
      assertNotEmpty(array, "The values of sql.join");
      return joinValues(array, separator, prefix, suffix);
    },

    /**
     * Conditionally add a part of the SQL string.
     *
     * You can prefer using 'if' over the ternary operator for
     * better readability (when using prettier or biome).
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * const getUsers = (limit?: number) => sql`
     *   SELECT id FROM users
     *   ${sql.if(
     *     limit !== undefined,
     *     () => sql`LIMIT ${limit}` // 👈 "then" as second parameter
     *   )}
     * `;
     * ```
     *
     * @throws {unknown} If the selected callback throws.
     */
    if(
      condition: boolean,
      then: () => SqlTag<unknown>,
      otherwise: () => SqlTag<unknown> = () => sql.empty
    ): SqlTag<unknown> {
      return condition ? then() : otherwise();
    },

    /**
     * Name of a table, a column... quoted when the query is compiled. Each
     * argument is one part of a qualified name, from 1 to 3 parts (ie:
     * database, schema and table). They can be given as an array.
     *
     * Quoting prevents sql injection, it doesn't restrict which table or
     * column is reached: check the names given by a user.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * const query = sql`SELECT * FROM ${sql.identifier('main', 'users')}`;
     *
     * query.compile({ dialect: 'duckdb' }).sql;     // SELECT * FROM "main"."users"
     * query.compile({ dialect: 'databricks' }).sql; // SELECT * FROM `main`.`users`
     *
     * // The same, from an array
     * sql.identifier(['main', 'users']);
     * ```
     *
     * @throws {TypeError} If there isn't 1 to 3 parts, or one is empty or contains a NUL character.
     */
    identifier,

    /**
     * Combine optional filters with AND: false, null, undefined and empty
     * fragments are skipped. Renders `1 = 1` when no filter is left.
     *
     * ⚠️ A skipped filter returns more rows, don't use it for a mandatory
     * condition that could be missing.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * const query = sql`
     *   SELECT id FROM users
     *   WHERE ${sql.and([
     *     sql`status = ${status}`,
     *     minAge !== undefined && sql`age >= ${minAge}`,
     *   ])}
     * `;
     * // WHERE ((status = ?) AND (age >= ?))
     * ```
     *
     * @throws {TypeError} If a filter isn't a sql fragment.
     */
    and(filters: readonly Filter[]): SqlTag<unknown> {
      const kept = getFilters(filters);
      return kept.length === 0
        ? createFragment(["1 = 1"])
        : combineFilters(kept, "AND");
    },

    /**
     * WHERE clause of optional filters, combined with AND like `sql.and`.
     * Renders nothing when no filter is left.
     *
     * ⚠️ Without filter, every row is returned, updated or deleted. Don't use
     * it for a mandatory condition that could be missing.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * const query = sql`
     *   SELECT id FROM users
     *   ${sql.where([
     *     status !== undefined && sql`status = ${status}`,
     *     minAge !== undefined && sql`age >= ${minAge}`,
     *   ])}
     * `;
     * // both:    WHERE ((status = ?) AND (age >= ?))
     * // status:  WHERE (status = ?)
     * // neither: no WHERE
     * ```
     *
     * @throws {TypeError} If a filter isn't a sql fragment.
     */
    where(filters: readonly Filter[]): SqlTag<unknown> {
      const kept = getFilters(filters);
      return kept.length === 0
        ? emptyFragment
        : combineFilters(kept, "AND", "WHERE ");
    },

    /**
     * Combine filters with OR: false, null, undefined and empty fragments are
     * skipped.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * const query = sql`
     *   SELECT id FROM users
     *   WHERE tenant = ${tenant}
     *   AND ${sql.or([sql`name = ${search}`, sql`email = ${search}`])}
     * `;
     * // WHERE tenant = ? AND ((name = ?) OR (email = ?))
     * ```
     *
     * @throws {TypeError} If a filter isn't a sql fragment, or no filter is left.
     */
    or(filters: readonly Filter[]): SqlTag<unknown> {
      const kept = getFilters(filters);
      assertNotEmpty(kept, "The filters of sql.or");
      return combineFilters(kept, "OR");
    },

    /**
     * GROUP BY clause, or nothing without item: `false`, `null`, `undefined`
     * and the empty fragments are skipped.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * sql`
     *   SELECT count(*) AS total FROM users
     *   ${sql.groupBy([sql`country`, byCity && sql`city`])}
     * `;
     * // GROUP BY country, city
     * ```
     *
     * @throws {TypeError} If an item isn't a sql fragment.
     */
    groupBy(items: readonly Filter[]): SqlTag<unknown> {
      return createListClause(
        "GROUP BY ",
        getFilters(items, "An item of sql.groupBy")
      );
    },

    orderBy,

    /**
     * Optional parts of a query, ie: joins. `false`, `null`, `undefined` and
     * the empty fragments are skipped, and nothing is written when none is left.
     *
     * Only fragments are accepted, a string throws. They are separated by a new
     * line: a `--` comment at the end of one doesn't hide the next.
     *
     * ⚠️ A skipped INNER JOIN can return more rows. Write a join that restricts
     * the access in the query, not in the list.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * const query = sql`
     *   SELECT u.id FROM users u
     *   ${sql.fragments([
     *     withOrders && sql`LEFT JOIN orders o ON o.user_id = u.id`,
     *     withCountry && sql`JOIN countries c ON c.id = u.country_id`,
     *   ])}
     * `;
     * ```
     *
     * @throws {TypeError} If an item isn't a sql fragment.
     */
    fragments(items: readonly Filter[]): SqlTag<unknown> {
      const kept = getFilters(items, "An item of sql.fragments");
      return kept.length === 0 ? emptyFragment : joinValues(kept, "\n");
    },

    /**
     * Condition matching the rows whose column is in the list. An empty list
     * matches no row.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * sql`SELECT * FROM users WHERE ${sql.in(sql`id`, [1, 2])}`;
     * // SELECT * FROM users WHERE id IN (?, ?)
     *
     * sql`SELECT * FROM users WHERE ${sql.in(sql`id`, [])}`;
     * // SELECT * FROM users WHERE 1 = 0
     * ```
     *
     * @throws {TypeError} If the column isn't a sql fragment, or if a value is null or undefined.
     */
    in(column: SqlTag<unknown>, values: readonly unknown[]): SqlTag<unknown> {
      return createInCondition("sql.in", column, values);
    },

    /**
     * Condition matching the rows whose column isn't in the list. An empty
     * list matches every row.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * sql`SELECT * FROM users WHERE ${sql.notIn(sql`id`, [1, 2])}`;
     * // SELECT * FROM users WHERE id NOT IN (?, ?)
     *
     * sql`SELECT * FROM users WHERE ${sql.notIn(sql`id`, [])}`;
     * // SELECT * FROM users WHERE 1 = 1
     * ```
     *
     * @throws {TypeError} If the column isn't a sql fragment, or if a value is null or undefined.
     */
    notIn(
      column: SqlTag<unknown>,
      values: readonly unknown[]
    ): SqlTag<unknown> {
      return createInCondition("sql.notIn", column, values);
    },

    /**
     * LIKE condition matching a text literally: `%`, `_` and `\` have no
     * special meaning in it. Write the column before, and NOT if needed.
     *
     * An empty text matches every row whose column isn't null.
     *
     * `ignoreCase` is ILIKE where it exists. MySQL, SQLite and SQL Server only
     * have LIKE: the collation decides, the default one ignores the case. With
     * Oracle, `compile()` throws.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * sql`SELECT * FROM users WHERE name ${sql.like({ contains: 'Ada' })}`;
     * // name LIKE ?                 values: ['%Ada%']
     *
     * sql`SELECT * FROM users WHERE name ${sql.like({ startsWith: '50%', ignoreCase: true })}`;
     * // name ILIKE ? ESCAPE '!'     values: ['50!%%']
     * ```
     *
     * @throws {TypeError} If there isn't exactly one text to search.
     */
    like({
      contains,
      startsWith,
      endsWith,
      ignoreCase = false,
    }: LikeOptions): SqlTag<unknown> {
      const texts: unknown[] = [contains, startsWith, endsWith].filter(
        (value) => value !== undefined
      );
      const [text] = texts;
      if (texts.length !== 1 || typeof text !== "string") {
        throw new TypeError(
          "sql.like needs one string: contains, startsWith or endsWith"
        );
      }
      return createFragment([
        {
          like: text,
          before: startsWith === undefined ? "%" : "",
          after: endsWith === undefined ? "%" : "",
          ignoreCase,
        },
      ]);
    },

    /**
     * Columns and values of an INSERT, from objects. A value can be a sql
     * fragment.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * const rows = [{ name: 'Ada', age: 36 }, { name: 'Alan', age: 41 }];
     *
     * const query = sql`INSERT INTO users ${sql.insert(rows, ['name', 'age'])}`;
     *
     * query.compile({ dialect: 'duckdb' }).sql;
     * // INSERT INTO users ("name", "age") VALUES ($1, $2), ($3, $4)
     * ```
     *
     * @throws {TypeError} If the rows or the columns are empty, or a value is undefined.
     */
    insert<TRow extends object>(
      rows: readonly TRow[],
      columns: readonly (keyof TRow & string)[]
    ): SqlTag<unknown> {
      assertNotEmpty(rows, "The rows of sql.insert");
      assertNotEmpty(columns, "The columns of sql.insert");
      const parts = appendList(
        [],
        // from: map would skip the holes of a sparse array, this throws
        Array.from(columns, (column) => identifier(column)),
        ", ",
        "(",
        ") VALUES "
      );
      for (const [i, row] of rows.entries()) {
        appendList(
          parts,
          columns.map((column) => getColumnValue(row, column)),
          ", ",
          i > 0 ? ", (" : "(",
          ")"
        );
      }
      return createFragment(parts);
    },

    /**
     * Assignments of an UPDATE, from an object. A value can be a sql fragment.
     *
     * @example
     * ```typescript
     * import { sql } from '@flowblade/sql-tag';
     *
     * const user = { id: 1, name: 'Ada', age: 36 };
     *
     * const query = sql`
     *   UPDATE users SET ${sql.set(user, ['name', 'age'])} WHERE id = ${user.id}
     * `;
     *
     * query.compile({ dialect: 'duckdb' }).sql;
     * // UPDATE users SET "name" = $1, "age" = $2 WHERE id = $3
     * ```
     *
     * @throws {TypeError} If the columns are empty, or a value is undefined.
     */
    set<TRow extends object>(
      row: TRow,
      columns: readonly (keyof TRow & string)[]
    ): SqlTag<unknown> {
      assertNotEmpty(columns, "The columns of sql.set");
      const parts: SqlPart[] = [];
      for (const [i, column] of columns.entries()) {
        appendList(
          parts,
          [identifier(column), getColumnValue(row, column)],
          " = ",
          i > 0 ? ", " : ""
        );
      }
      return createFragment(parts);
    },
  }
);

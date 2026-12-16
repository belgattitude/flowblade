import sqlt, {
  bulk,
  empty,
  join,
  raw,
  Sql,
  type RawValue,
} from "sql-template-tag";

import type { SqlTag } from "./types";

const fragmentsKey = Symbol.for("@flowblade/sql-tag/fragments");
type FragmentRegistry = { [fragmentsKey]?: WeakSet<object> };
const sharedRegistry = globalThis as FragmentRegistry;
let fragmentRegistry = sharedRegistry[fragmentsKey];
if (fragmentRegistry === undefined) {
  fragmentRegistry = new WeakSet<object>();
  sharedRegistry[fragmentsKey] = fragmentRegistry;
}

const register = <T extends object>(fragment: T): T => {
  fragmentRegistry.add(fragment);
  return fragment;
};

/**
 * `sql-template-tag` recognizes a nested fragment with `instanceof Sql`. A
 * bundler can load the library several times, so fragments created by another
 * Flowblade copy are registered in a shared WeakSet and safely re-wrapped.
 * Objects that merely have `strings` and `values` properties stay bound.
 */
const adopt = (value: RawValue): RawValue => {
  if (
    value instanceof Object &&
    fragmentRegistry.has(value) &&
    !(value instanceof Sql)
  ) {
    const other = value as { strings: string[]; values: unknown[] };
    return register(new Sql(other.strings, other.values));
  }
  return value;
};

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
 * @throws {TypeError} If the template strings and interpolated values do not
 *   form a valid SQL fragment.
 */

export const sql = Object.assign(
  <T = unknown>(
    sqlFragments: TemplateStringsArray,
    ...parameters: RawValue[]
  ): SqlTag<T[]> =>
    register(
      sqlt(sqlFragments, ...parameters.map((value) => adopt(value)))
    ) as SqlTag<T[]>,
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
      return register(empty) as SqlTag<null>;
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
     * insert.sql;    //=> "INSERT INTO product (name, price, stock, status) VALUES (?,?,?,?),(?,?,?,?),(?,?,?,?)"
     * insert.values; //=> ["Laptop", 999.99, 50, "active", "Keyboard", 79.99, 100, "active"]
     * ```
     *
     * @throws {TypeError} If `data` is empty, contains an empty row, or its
     *   rows have different lengths.
     */
    bulk<T = unknown>(
      data: readonly (readonly RawValue[])[],
      separator?: string,
      prefix?: string,
      suffix?: string
    ): SqlTag<T> {
      return register(bulk(data, separator, prefix, suffix)) as SqlTag<T>;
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
     * );
     * ```
     */
    raw<T = unknown>(sql: string | number): SqlTag<T> {
      const sqlString = String(sql);
      return register(raw(sqlString)) as SqlTag<T>;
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
     *       WHERE id in ${sql.join(ids)}
     *       AND ${sql.join([
     *         sql`tenant = ${tenant}`,
     *         sql`organization = ${organization}`
     *       ], 'AND')}
     *     `;
     * ```
     *
     * @throws {TypeError} If `array` is empty.
     */
    join(
      array: readonly RawValue[],
      separator = ", ",
      prefix?: string,
      suffix?: string
    ): SqlTag<unknown> {
      return register(
        join(
          array.map((value) => adopt(value)),
          separator,
          prefix,
          suffix
        )
      ) as SqlTag<unknown>;
    },

    /**
     * Conditionally add a part of the SQL string.
     *
     * You can prefer using 'if' over the ternary operator for
     * better readability (when using prettier or biome)/
     *
     * ```typescript
     * const userIds: string[] = []; // Parameters
     *
     * const query = sql<>`
     *    SELECT id, username FROM users
     *    WHERE 1=1
     *    ${sql.if(
     *      params.ids.length > 0,
     *      () => sql`AND id IN (${sql.join(userIds.ids)})`  // 👈 "then" as second parameter
     *      () => sql.empty   // 👈 Optional 'else' as third parameter (default to sql.empty)
     *    )}
     *  `;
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
  }
);

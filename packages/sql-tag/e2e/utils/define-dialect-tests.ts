import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { sql, type SqlDialect, type SqlTag } from "../../src";
import { likeCases, names } from "./like-cases";

export type DialectConnection = {
  /** Run a compiled query, and return its rows if any. */
  run: (
    text: string,
    values: unknown[]
  ) => Promise<Record<string, unknown>[]> | Record<string, unknown>[];
  close: () => Promise<void> | void;
};

type Params = {
  /** Name of the tests, the dialect by default. */
  name?: string;
  dialect: SqlDialect;
  connect: () => Promise<DialectConnection> | DialectConnection;
  /** Whether LIKE is case-sensitive, with the default collation. */
  isLikeCaseSensitive: boolean;
  /** Whether `sql.like` can ignore the case. Default to true. */
  hasIgnoreCase?: boolean;
  /** Name of the test table, with the quotes of every dialect by default. */
  tableName?: string;
};

// Always quoted: Oracle converts the other names to uppercase
const idColumn = sql.identifier("id");
const nameColumn = sql.identifier("name");

const getFilter = (params: { ids?: number[]; name?: string }) =>
  sql.where([
    params.ids !== undefined && sql.in(idColumn, params.ids),
    params.name !== undefined && sql`${nameColumn} = ${params.name}`,
  ]);

/**
 * Same tests for every dialect, on a real database: the generated SQL must be
 * accepted, and give the same rows.
 */
export const defineDialectTests = ({
  dialect,
  name = dialect,
  connect,
  isLikeCaseSensitive,
  hasIgnoreCase = true,
  tableName = 'we"i`r[d] t',
}: Params): void => {
  describe(`sql-tag ${name} e2e`, () => {
    let connection: DialectConnection | undefined;
    const table = sql.identifier(tableName);

    const run = async (query: SqlTag<unknown>) => {
      if (connection === undefined) {
        throw new Error("Not connected");
      }
      const compiled = query.compile({ dialect });
      return await connection.run(compiled.sql, compiled.values);
    };
    const getNames = async (condition: SqlTag<unknown>) => {
      const rows = await run(
        sql`SELECT ${nameColumn} FROM ${table} ${condition} ORDER BY ${idColumn}`
      );
      return rows.map((row) => row.name);
    };

    beforeAll(async () => {
      connection = await connect();
      await run(
        sql`CREATE TABLE ${table} (${idColumn} INTEGER, ${nameColumn} VARCHAR(50))`
      );
      const rows = names.map((value, i) => {
        return { id: i + 1, name: value };
      });
      await run(sql`INSERT INTO ${table} ${sql.insert(rows, ["id", "name"])}`);
    });

    afterAll(async () => {
      try {
        await run(sql`DROP TABLE ${table}`);
      } finally {
        await connection?.close();
      }
    });

    it("should filter with parameters", async () => {
      await expect(getNames(getFilter({}))).resolves.toStrictEqual(names);
      await expect(getNames(getFilter({ ids: [3, 4] }))).resolves.toStrictEqual(
        ["50%", "500"]
      );
      await expect(
        getNames(getFilter({ ids: [3, 4], name: "500" }))
      ).resolves.toStrictEqual(["500"]);
    });

    it("should match a list, even when it is empty", async () => {
      const [first, ...others] = names;

      await expect(
        getNames(sql`WHERE ${sql.in(idColumn, [1])}`)
      ).resolves.toStrictEqual([first]);
      await expect(
        getNames(sql`WHERE ${sql.notIn(idColumn, [1])}`)
      ).resolves.toStrictEqual(others);
      // Numbers and texts: some databases compare the type of an empty list
      for (const column of [idColumn, nameColumn]) {
        await expect(
          getNames(sql`WHERE ${sql.in(column, [])}`)
        ).resolves.toStrictEqual([]);
        await expect(
          getNames(sql`WHERE ${sql.notIn(column, [])}`)
        ).resolves.toStrictEqual(names);
      }
      await expect(
        getNames(sql`WHERE NOT ${sql.in(idColumn, [])} AND ${idColumn} = ${1}`)
      ).resolves.toStrictEqual([first]);
    });

    it("should sort and group", async () => {
      const isFirst = sql`CASE WHEN ${idColumn} = 1 THEN 1 ELSE 0 END`;
      const sorted = await run(sql`
        SELECT ${idColumn} FROM ${table}
        ${sql.orderBy(
          [
            { by: "first", direction: "desc" },
            { by: "id", direction: "desc" },
          ],
          { first: isFirst, id: idColumn }
        )}
      `);

      expect(sorted.map((row) => Number(row.id))).toStrictEqual([
        1,
        ...names.slice(1).map((_, i) => names.length - i),
      ]);

      const total = sql.identifier("total");
      const grouped = await run(sql`
        SELECT count(*) AS ${total} FROM ${table}
        ${sql.groupBy([isFirst])} ${sql.orderBy([sql`count(*)`])}
      `);

      expect(grouped.map((row) => Number(row.total))).toStrictEqual([
        1,
        names.length - 1,
      ]);
    });

    it.each([
      { first: false, second: false, expected: names.length },
      { first: true, second: false, expected: 2 },
      { first: true, second: true, expected: 1 },
    ])(
      "should add the optional joins: $first, $second",
      async ({ first, second, expected }) => {
        const rows = await run(sql`
          SELECT count(*) AS ${sql.identifier("total")} FROM ${table} a
          ${sql.fragments([
            first &&
              sql`INNER JOIN ${table} b ON b.${idColumn} = a.${idColumn} AND b.${idColumn} <= ${2} -- first`,
            second &&
              sql`INNER JOIN ${table} c ON c.${idColumn} = a.${idColumn} AND c.${idColumn} >= ${2}`,
          ])}
          WHERE a.${idColumn} >= ${1}
        `);

        expect(Number(rows[0]?.total)).toBe(expected);
      }
    );

    it("should insert, update and delete", async () => {
      await run(
        sql`INSERT INTO ${table} (${idColumn}, ${nameColumn}) VALUES ${sql.bulk([[100, "it's"]])}`
      );
      await run(
        sql`UPDATE ${table} SET ${sql.set({ name: "'; --" }, ["name"])} WHERE ${idColumn} = ${100}`
      );

      await expect(
        getNames(sql`WHERE ${idColumn} = ${100}`)
      ).resolves.toStrictEqual(["'; --"]);

      await run(
        sql`DELETE FROM ${table} WHERE ${idColumn} = ${sql.number(100)}`
      );

      await expect(getNames(sql.empty)).resolves.toStrictEqual(names);
    });

    it.each(likeCases)(
      "should match a text literally: $label",
      async ({ options, expected, expectedIgnoreCase }) => {
        await expect(
          getNames(sql`WHERE ${nameColumn} ${sql.like(options)}`)
        ).resolves.toStrictEqual(
          isLikeCaseSensitive ? expected : expectedIgnoreCase
        );

        const ignoringCase = getNames(
          sql`WHERE ${nameColumn} ${sql.like({ ...options, ignoreCase: true })}`
        );

        await (hasIgnoreCase
          ? expect(ignoringCase).resolves.toStrictEqual(expectedIgnoreCase)
          : expect(ignoringCase).rejects.toThrow(/UPPER/));
      }
    );
  });
};

import { sql, type SqlTag } from "@flowblade/sql-tag";
import * as tedious from "tedious";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import "./create-mssql-datasource.ts";

const names = [
  "Ada",
  "ADA",
  "50%",
  "500",
  "a_b",
  "aXb",
  "a!b",
  "a!%b",
  "[ab]",
  "a]",
  "back\\slash",
  "back\\%",
];
const texts = [
  "Ada",
  "50%",
  "_",
  "!",
  "!%",
  "\\",
  "\\%",
  "%",
  "[ab]",
  "[",
  "]",
];
const matchers = {
  contains: (name: string, text: string) => name.includes(text),
  startsWith: (name: string, text: string) => name.startsWith(text),
  endsWith: (name: string, text: string) => name.endsWith(text),
};
const searches = texts.flatMap((text) =>
  Object.entries(matchers).map(([method, matches]) => {
    return {
      label: `${method} ${text}`,
      options: { [method]: text } as unknown as Parameters<typeof sql.like>[0],
      // LIKE ignores the case, with the default collation
      expected: names.filter((name) =>
        matches(name.toLowerCase(), text.toLowerCase())
      ),
    };
  })
);

/**
 * The sqlserver dialect of the sql tag, with the driver directly: Kysely has
 * its own parameter names.
 */
describe("sql-tag sqlserver e2e", () => {
  let connection: tedious.Connection;

  const run = async (query: SqlTag<unknown>) => {
    const { sql: text, values } = query.compile({ dialect: "sqlserver" });
    const { promise, resolve, reject } =
      Promise.withResolvers<Record<string, unknown>[]>();
    const rows: Record<string, unknown>[] = [];
    const request = new tedious.Request(text, (error) => {
      if (error) {
        reject(error);
      } else {
        resolve(rows);
      }
    });
    for (const [i, value] of values.entries()) {
      const type =
        typeof value === "number" ? tedious.TYPES.Int : tedious.TYPES.NVarChar;
      request.addParameter(`p${i + 1}`, type, value);
    }
    request.on(
      "row",
      (columns: { metadata: { colName: string }; value: unknown }[]) => {
        rows.push(
          Object.fromEntries(
            columns.map(({ metadata, value }) => [metadata.colName, value])
          )
        );
      }
    );
    connection.execSql(request);
    return await promise;
  };

  beforeAll(async () => {
    const { host, port, database, username, password } = inject("mssql");
    connection = new tedious.Connection({
      server: host,
      authentication: {
        type: "default",
        options: { userName: username, password },
      },
      options: { database, port, trustServerCertificate: true, encrypt: false },
    });
    const { promise, resolve, reject } = Promise.withResolvers<undefined>();
    // eslint-disable-next-line promise/prefer-await-to-callbacks -- api of tedious
    connection.connect((error) => {
      if (error) {
        reject(error);
      } else {
        resolve(undefined);
      }
    });
    await promise;
  });

  afterAll(() => {
    connection.close();
  });

  it("should quote the identifiers and send the parameters", async () => {
    const rows = [
      { id: 1, "we]ird": "a" },
      { id: 2, "we]ird": "b" },
    ];
    const result = await run(sql`
      DECLARE @t TABLE (id INT, ${sql.identifier("we]ird")} NVARCHAR(10));
      INSERT INTO @t ${sql.insert(rows, ["id", "we]ird"])};
      UPDATE @t SET ${sql.set({ "we]ird": "c" }, ["we]ird"])} WHERE id = ${2};
      SELECT TOP ${sql.number(10)} * FROM @t ORDER BY id;
    `);

    expect(result).toStrictEqual([
      { id: 1, "we]ird": "a" },
      { id: 2, "we]ird": "c" },
    ]);
  });

  it.each(searches)(
    "should match a text literally: $label",
    async ({ options, expected }) => {
      const rows = await run(sql`
      SELECT name FROM (VALUES ${sql.bulk(names.map((name) => [name]))}) AS t(name)
      WHERE name ${sql.like({ ...options, ignoreCase: true })}
    `);

      expect(rows.map(({ name }) => name)).toStrictEqual(expected);
    }
  );
});

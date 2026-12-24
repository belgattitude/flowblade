import { SQL } from "bun";
import { describe, expect, it } from "vitest";

import { getBunSqlDatabase } from "./get-bun-sql-database.ts";

// new SQL() doesn't connect
describe(getBunSqlDatabase, () => {
  it.for([
    ["postgres", new SQL("postgres://localhost/test")],
    ["postgres", new SQL({ hostname: "localhost" })],
    ["sqlite", new SQL("sqlite://:memory:")],
    ["sqlite", new SQL({ adapter: "sqlite", filename: ":memory:" })],
    ["sqlite", new SQL({ adapter: "sqlite" })],
  ] as const)("should be %s", ([expected, connection]) => {
    expect(getBunSqlDatabase(connection)).toBe(expected);
  });

  it.for(["mysql", "mariadb"])("should refuse %s", (protocol) => {
    expect(() =>
      getBunSqlDatabase(new SQL(`${protocol}://localhost/test`))
    ).toThrow(
      `The database '${protocol}' isn't supported, only Postgres and SQLite in memory`
    );
  });

  it("should refuse what isn't a connection of Bun", () => {
    expect(() => getBunSqlDatabase({ options: {} } as unknown as SQL)).toThrow(
      "The database 'undefined' isn't supported"
    );
  });

  it("should refuse a SQLite file", () => {
    const connection = {
      options: { adapter: "sqlite", filename: "./app.db" },
    } as unknown as SQL;

    expect(() => getBunSqlDatabase(connection)).toThrow(
      'Only the SQLite databases in memory (":memory:") are supported, not the files'
    );
  });

  it("should refuse the client of a transaction", async () => {
    await using connection = new SQL("sqlite://:memory:");

    await connection.begin(async (client) => {
      expect(() => getBunSqlDatabase(client)).toThrow(
        "not the client of reserve() or begin()"
      );
    });
  });
});

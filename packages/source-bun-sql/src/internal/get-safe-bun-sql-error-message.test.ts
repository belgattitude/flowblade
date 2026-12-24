import { SQL } from "bun";
import { describe, expect, it } from "vitest";

import { getSafeBunSqlErrorMessage } from "./get-safe-bun-sql-error-message.ts";

describe(getSafeBunSqlErrorMessage, () => {
  it("should only give the code of a Postgres error", () => {
    const error = Object.assign(
      new Error('invalid input syntax for type integer: "secret"'),
      { code: "ERR_POSTGRES_SERVER_ERROR", errno: "22P02" }
    );

    expect(getSafeBunSqlErrorMessage(error)).toBe("Query failed (code 22P02)");
  });

  it("should only give the code of a SQLite error", async () => {
    await using connection = new SQL("sqlite://:memory:");
    const error: unknown = await connection
      .unsafe("select * from secret")
      .catch((error_: unknown) => error_);

    expect(getSafeBunSqlErrorMessage(error)).toBe(
      "Query failed (code SQLITE_ERROR)"
    );
  });

  it("should give the code of Bun without the one of the database", () => {
    const error = Object.assign(new Error("Failed to connect to secret"), {
      code: "ERR_POSTGRES_CONNECTION_REFUSED",
    });

    expect(getSafeBunSqlErrorMessage(error)).toBe(
      "Query failed (code ERR_POSTGRES_CONNECTION_REFUSED)"
    );
  });

  it.for([
    [new Error("Too slow"), "Too slow"],
    [Object.assign(new Error("No file"), { code: "ENOENT" }), "No file"],
    ["text", "text"],
    [null, "Unknown error"],
    [undefined, "Unknown error"],
  ] as const)("should keep the other errors: %s", ([error, expected]) => {
    expect(getSafeBunSqlErrorMessage(error)).toBe(expected);
  });
});

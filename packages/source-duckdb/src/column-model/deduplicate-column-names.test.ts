import { describe, expect } from "vitest";

import { duckTest as it } from "../../tests/utils/duck-test.ts";
import { deduplicateColumnNames } from "./deduplicate-column-names.ts";

describe(deduplicateColumnNames, () => {
  it("should suffix the duplicates", () => {
    expect(deduplicateColumnNames(["a", "b", "a", "a"])).toStrictEqual([
      "a",
      "b",
      "a:1",
      "a:2",
    ]);
    expect(deduplicateColumnNames([])).toStrictEqual([]);
  });

  it("should preserve a collision with an existing generated suffix", () => {
    const names = ["a", "a", "a:1"];
    expect(deduplicateColumnNames(names)).toStrictEqual(["a", "a:1", "a:1"]);
  });

  it("should give the same names as DuckDB", async ({ ds }) => {
    const result = await ds
      .getConnection()
      .runAndReadAll("SELECT 1 AS a, 2 AS b, 3 AS a, 4 AS a, 5 AS b");
    const names: string[] = [];
    for (let i = 0; i < result.columnCount; i++) {
      names.push(result.columnName(i));
    }
    expect(deduplicateColumnNames(names)).toStrictEqual(
      result.deduplicatedColumnNames()
    );
  });

  it("should match DuckDB when a generated suffix collides with a name", async ({
    ds,
  }) => {
    const result = await ds
      .getConnection()
      .runAndReadAll('SELECT 1 AS a, 2 AS a, 3 AS "a:1"');
    const names: string[] = [];
    for (let index = 0; index < result.columnCount; index++) {
      names.push(result.columnName(index));
    }
    expect(deduplicateColumnNames(names)).toStrictEqual(
      result.deduplicatedColumnNames()
    );
  });
});

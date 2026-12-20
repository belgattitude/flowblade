import { describe, expect, it } from "vitest";

import { getResultColumns } from "./get-result-columns.ts";

describe(getResultColumns, () => {
  it("should zip the deduplicated names and the types", () => {
    expect(
      getResultColumns({
        deduplicatedColumnNames: () => ["a", "a:1"],
        columnTypes: () => ["INTEGER", "VARCHAR"],
      })
    ).toStrictEqual([
      { name: "a", type: "INTEGER" },
      { name: "a:1", type: "VARCHAR" },
    ]);
  });

  it("should return no column for an empty result", () => {
    expect(
      getResultColumns({
        deduplicatedColumnNames: () => [],
        columnTypes: () => [],
      })
    ).toStrictEqual([]);
  });
});

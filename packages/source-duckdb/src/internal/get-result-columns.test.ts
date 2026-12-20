import { describe, expect, it } from "vitest";

import { getResultColumns } from "./get-result-columns.ts";

describe(getResultColumns, () => {
  it("should zip the deduplicated names and the types", () => {
    expect(
      getResultColumns({
        deduplicatedColumnNames: () => ["a", "a:1"],
        columnTypes: () => [
          { typeId: 4, toString: () => "INTEGER" },
          { typeId: 17, toString: () => "VARCHAR" },
        ],
      })
    ).toStrictEqual([
      { name: "a", type: "INTEGER", typeId: 4 },
      { name: "a:1", type: "VARCHAR", typeId: 17 },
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

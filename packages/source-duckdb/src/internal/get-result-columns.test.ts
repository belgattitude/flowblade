import type { DuckDBType } from "@duckdb/node-api";
import { describe, expect, it } from "vitest";

import { getResultColumnModel } from "./get-result-columns.ts";

describe(getResultColumnModel, () => {
  it("should build an iterable model from deduplicated names and types", () => {
    const model = getResultColumnModel({
      deduplicatedColumnNames: () => ["a", "a:1"],
      columnTypes: () =>
        [
          { typeId: 4, toString: () => "INTEGER" },
          { typeId: 17, toString: () => "VARCHAR" },
        ] as unknown as DuckDBType[],
    });

    expect([...model].map((column) => column.id)).toStrictEqual(["a", "a:1"]);
    expect(model.getColumn("a")?.source).toStrictEqual({
      sqlType: "INTEGER",
      typeId: 4,
    });
    expect(model.getColumn("a:1")?.type).toStrictEqual({ kind: "string" });
  });

  it("should return an empty model for an empty result", () => {
    expect(
      getResultColumnModel({
        deduplicatedColumnNames: () => [],
        columnTypes: () => [],
      }).size
    ).toBe(0);
  });
});

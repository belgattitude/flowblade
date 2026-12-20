import { describe, expect } from "vitest";

import { duckTest as it } from "../../tests/utils/duck-test.ts";
import { createDuckdbColumnModel } from "./create-duckdb-column-model.ts";

describe(createDuckdbColumnModel, () => {
  it("should create the model of a result, keeping the source types", async ({
    ds,
  }) => {
    const result = await ds
      .getConnection()
      .runAndReadAll("SELECT 1::INTEGER AS id, 1.5::DECIMAL(10,2) AS price");
    const model = createDuckdbColumnModel({
      names: result.deduplicatedColumnNames(),
      types: result.columnTypes(),
    });
    expect(model.columns).toStrictEqual([
      {
        id: "id",
        type: { kind: "number", integer: true },
        source: { sqlType: "INTEGER", typeId: 4 },
      },
      {
        id: "price",
        type: { kind: "decimal", precision: 10, scale: 2 },
        source: { sqlType: "DECIMAL(10,2)", typeId: 19 },
      },
    ]);
  });

  it("should use the deduplicated names for duplicate columns", async ({
    ds,
  }) => {
    const result = await ds
      .getConnection()
      .runAndReadAll("SELECT 1 AS a, 'x' AS a");
    const model = createDuckdbColumnModel({
      names: result.deduplicatedColumnNames(),
      types: result.columnTypes(),
    });
    expect(model.ids()).toStrictEqual(["a", "a:1"]);
  });
});

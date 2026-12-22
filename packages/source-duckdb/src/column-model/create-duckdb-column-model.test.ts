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
    expect(() =>
      createDuckdbColumnModel({ names: [], types: result.columnTypes() })
    ).toThrow("Expected 2 column names, received 0");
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

  it("should keep the last type for colliding row-object keys", async ({
    ds,
  }) => {
    const result = await ds
      .getConnection()
      .runAndReadAll(
        "SELECT 1::INTEGER AS a, 'overwritten' AS a, 3.5::DOUBLE AS \"a:1\""
      );
    const names = result.deduplicatedColumnNames();
    const types = result.columnTypes();
    const rowKeys = Object.keys(result.getRowObjectsJson()[0]!);
    const model = createDuckdbColumnModel({ names, types });

    expect(names).toStrictEqual(["a", "a:1", "a:1"]);
    expect(model.ids()).toStrictEqual(rowKeys);
    expect(model.getColumn("a:1")?.type).toStrictEqual({
      kind: "number",
      nonFinite: "string",
    });
  });
});

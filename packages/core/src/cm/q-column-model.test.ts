import { describe, expect, it } from "vitest";

import { type QColumn, QColumnModel } from "./q-column-model";
import { type QColumnType, getColumnJsType } from "./q-column-type";

const columns: QColumn[] = [
  { id: "id", type: { kind: "number", integer: true } },
  { id: "name", type: { kind: "string", maxLength: 50 }, label: "Name" },
  { id: "price", type: { kind: "decimal", precision: 10, scale: 2 } },
];

describe(QColumnModel, () => {
  it("should expose the columns in order", () => {
    const cm = new QColumnModel({ columns });
    expect(cm.columns).toStrictEqual(columns);
    expect([...cm]).toStrictEqual(columns);
    expect(cm.ids()).toStrictEqual(["id", "name", "price"]);
    expect(cm.size).toBe(3);
    expect(new QColumnModel().size).toBe(0);
  });

  it("should find columns by id", () => {
    const cm = new QColumnModel({ columns });
    expect(cm.hasColumn("name")).toBe(true);
    expect(cm.hasColumn("nope")).toBe(false);
    expect(cm.getColumn("name")?.label).toBe("Name");
    expect(cm.getColumn("nope")).toBeNull();
    expect(cm.getJsType("price")).toBe("string");
    expect(cm.getJsType("nope")).toBeNull();
  });

  it("should throw on a duplicate column id", () => {
    expect(
      () => new QColumnModel({ columns: [...columns, ...columns] })
    ).toThrow("Duplicate column id: id");
  });

  it("should be immutable", () => {
    const input = structuredClone(columns);
    const cm = new QColumnModel({ columns: input });
    const column = cm.getColumn("id") as { label?: string };
    expect(() => {
      column.label = "x";
    }).toThrow(TypeError);
    expect(() => {
      (cm.columns as unknown[]).push({});
    }).toThrow(TypeError);
    // not tied to the input
    input[0]!.label = "changed";
    expect(cm.getColumn("id")?.label).toBeUndefined();
  });

  describe("pick() and omit()", () => {
    it("should pick the columns, in the order asked", () => {
      const cm = new QColumnModel({ columns }).pick(["price", "id"]);
      expect(cm.ids()).toStrictEqual(["price", "id"]);
    });

    it("should omit the columns", () => {
      const cm = new QColumnModel({ columns }).omit(["name"]);
      expect(cm.ids()).toStrictEqual(["id", "price"]);
    });

    it("should throw on an unknown column", () => {
      const cm = new QColumnModel({ columns });
      expect(() => cm.pick(["nope"])).toThrow("Unknown column id: nope");
      expect(() => cm.omit(["nope"])).toThrow("Unknown column id: nope");
    });
  });

  describe("with()", () => {
    it("should override properties without changing the model", () => {
      const cm = new QColumnModel({ columns });
      const next = cm.with({
        name: { label: "Product name", hidden: true },
        price: { align: "right" },
      });
      expect(next.getColumn("name")).toStrictEqual({
        id: "name",
        type: { kind: "string", maxLength: 50 },
        label: "Product name",
        hidden: true,
      });
      expect(next.getColumn("price")?.align).toBe("right");
      expect(next.getColumn("id")).toStrictEqual(columns[0]);
      // the original is untouched
      expect(cm.getColumn("name")?.label).toBe("Name");
      expect(next.ids()).toStrictEqual(cm.ids());
    });

    it("should throw on an unknown column", () => {
      expect(() =>
        new QColumnModel({ columns }).with({ nope: { label: "x" } })
      ).toThrow("Unknown column id: nope");
    });
  });

  it("should be JSON serializable", () => {
    const cm = new QColumnModel({ columns });
    // the JSON round trip is the point, not a deep clone
    // oxlint-disable-next-line unicorn/prefer-structured-clone
    expect(JSON.parse(JSON.stringify(cm))).toStrictEqual(columns);
  });
});

describe(getColumnJsType, () => {
  const leaf: QColumnType = { kind: "number" };

  it.for([
    [{ kind: "string" }, "string"],
    [{ kind: "number" }, "number"],
    [{ kind: "boolean" }, "boolean"],
    [{ kind: "bigint" }, "string"],
    [{ kind: "decimal", precision: 10, scale: 2 }, "string"],
    [{ kind: "date" }, "string"],
    [{ kind: "time" }, "string"],
    [{ kind: "datetime" }, "string"],
    [{ kind: "uuid" }, "string"],
    [{ kind: "binary" }, "string"],
    [{ kind: "json" }, "string"],
    [{ kind: "enum", values: ["a"] }, "string"],
    [{ kind: "interval" }, "object"],
    [{ kind: "object", fields: {} }, "object"],
    [{ kind: "union", variants: {} }, "object"],
    [{ kind: "array", item: leaf }, "array"],
    [{ kind: "map", key: leaf, value: leaf }, "array"],
    [{ kind: "unknown" }, "unknown"],
  ] as [QColumnType, string][])("should map %j to %s", ([type, expected]) => {
    expect(getColumnJsType(type)).toBe(expected);
  });
});

describe("withRepresentations", () => {
  const model = new QColumnModel({
    columns: [
      { id: "id", type: { kind: "bigint" } },
      {
        id: "at",
        type: { kind: "datetime", as: "string", format: "duckdb" },
      },
      {
        id: "tags",
        type: {
          kind: "array",
          item: {
            kind: "object",
            fields: { when: { kind: "datetime" } },
          },
        },
      },
      { id: "name", type: { kind: "string" } },
    ],
  });

  it("should default to the string representations", () => {
    expect(model.getJsType("id")).toBe("string");
    expect(model.getJsType("at")).toBe("string");
  });

  it("should replace the representations, nested ones included", () => {
    const mapped = model.withRepresentations({
      datetime: "date",
      bigint: "bigint",
    });
    expect(mapped.getJsType("id")).toBe("bigint");
    // the string format is dropped with the string representation
    expect(mapped.getColumn("at")?.type).toStrictEqual({
      kind: "datetime",
      as: "date",
    });
    expect(mapped.getColumn("tags")?.type).toStrictEqual({
      kind: "array",
      item: {
        kind: "object",
        fields: { when: { kind: "datetime", as: "date" } },
      },
    });
    expect(mapped.getJsType("name")).toBe("string");
  });

  it("should set a format and not change the original model", () => {
    const mapped = model.withRepresentations({
      datetime: { as: "number", format: "epoch-ms" },
    });
    expect(mapped.getColumn("at")?.type).toStrictEqual({
      kind: "datetime",
      as: "number",
      format: "epoch-ms",
    });
    expect(mapped.getJsType("at")).toBe("number");
    expect(model.getColumn("at")?.type).toStrictEqual({
      kind: "datetime",
      as: "string",
      format: "duckdb",
    });
  });

  it("should give the js type of the representations", () => {
    expect(getColumnJsType({ kind: "binary", as: "bytes" })).toBe("bytes");
    expect(getColumnJsType({ kind: "json", as: "object" })).toBe("unknown");
    expect(
      getColumnJsType({
        kind: "map",
        key: { kind: "string" },
        value: { kind: "string" },
        as: "map",
      })
    ).toBe("object");
  });
});

import { describe, expect, it } from "vitest";

import { type QColumn, QColumnModel } from "./q-column-model";
import { type QColumnType, getColumnJsType } from "./q-column-type";

const columns: QColumn[] = [
  { id: "id", type: { kind: "number", integer: true } },
  {
    id: "name",
    type: { kind: "string", maxLength: 50 },
    display: { label: "Name" },
  },
  { id: "price", type: { kind: "decimal", precision: 10, scale: 2 } },
];

describe(QColumnModel, () => {
  it("should create an ordered model from column definitions", () => {
    const cm = QColumnModel.from([
      { id: "id", type: "number", nullable: false },
      { id: "name", type: "string", display: { label: "Product name" } },
      { id: "price", type: { kind: "decimal", precision: 10, scale: 2 } },
    ]);

    expect(cm.columns).toStrictEqual([
      { id: "id", type: { kind: "number" }, nullable: false },
      {
        id: "name",
        type: { kind: "string" },
        display: { label: "Product name" },
      },
      {
        id: "price",
        type: { kind: "decimal", precision: 10, scale: 2 },
      },
    ]);
  });

  it("should preserve a column name through creation and updates", () => {
    const cm = QColumnModel.from([
      { id: "alias", name: "original", type: "string" },
    ]);

    expect(cm.getColumn("alias")?.name).toBe("original");
    expect(
      cm.with({ alias: { name: "updated" } }).getColumn("alias")?.name
    ).toBe("updated");
  });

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
    expect(cm.getColumn("name")?.display?.label).toBe("Name");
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
    const column = cm.getColumn("id") as { display?: { hidden?: boolean } };

    expect(() => {
      column.display = { hidden: true };
    }).toThrow(TypeError);
    expect(() => {
      (cm.columns as unknown[]).push({});
    }).toThrow(TypeError);

    // not tied to the input
    input[0]!.display = { hidden: true };

    expect(cm.getColumn("id")?.display).toBeUndefined();
  });

  it("should snapshot nested type, source, and metadata values", () => {
    const input: QColumn[] = [
      {
        id: "profile",
        type: {
          kind: "object",
          fields: {
            tags: { kind: "array", item: { kind: "string" } },
          },
        },
        source: { sqlType: "STRUCT(tags VARCHAR[])" },
        display: { label: "Profile", width: 240 },
        meta: { grid: { colors: ["red"] } },
      },
    ];
    const cm = new QColumnModel({ columns: input });
    const mutableType = input[0]!.type as unknown as {
      fields: { tags: { item: { kind: string } } };
    };
    mutableType.fields.tags.item.kind = "number";
    input[0]!.source!.sqlType = "changed";
    input[0]!.display!.label = "Changed";
    (input[0]!.meta!.grid as { colors: string[] }).colors[0] = "blue";

    expect(cm.getColumn("profile")?.type).toStrictEqual({
      kind: "object",
      fields: { tags: { kind: "array", item: { kind: "string" } } },
    });
    expect(cm.getColumn("profile")?.source?.sqlType).toBe(
      "STRUCT(tags VARCHAR[])"
    );
    expect(cm.getColumn("profile")?.display).toStrictEqual({
      label: "Profile",
      width: 240,
    });
    expect(cm.getColumn("profile")?.meta).toStrictEqual({
      grid: { colors: ["red"] },
    });

    const picked = cm.pick(["profile"]);

    expect(() => {
      (
        picked.getColumn("profile")!.meta!.grid as { colors: string[] }
      ).colors[0] = "green";
    }).toThrow(TypeError);
    expect(() => {
      // not allowed by the types, frozen at runtime too
      (cm.getColumn("profile")!.display as { width: number }).width = 300;
    }).toThrow(TypeError);
    expect(cm.getColumn("profile")?.meta).toStrictEqual({
      grid: { colors: ["red"] },
    });
  });

  it("should snapshot class-based type objects", () => {
    class StringType {
      readonly kind = "string" as const;
      maxLength = 10;
    }
    const type = new StringType();
    const cm = QColumnModel.from([{ id: "name", type }]);

    type.maxLength = 20;

    expect(cm.getColumn("name")?.type).toStrictEqual({
      kind: "string",
      maxLength: 10,
    });

    const column = cm.getColumn("name");

    expect(column).not.toBeNull();
    expect(() => {
      (column!.type as { maxLength: number }).maxLength = 30;
    }).toThrow(TypeError);
  });

  it("should preserve symbol-keyed plain metadata", () => {
    const { iterator } = Symbol;
    const cm = QColumnModel.from([
      {
        id: "value",
        type: "string",
        meta: {
          *[iterator]() {
            yield 1;
          },
        },
      },
    ]);

    const meta = cm.getColumn("value")!.meta as unknown as {
      [iterator]: () => Iterable<number>;
    };

    expect([...(meta[iterator]?.() ?? [])]).toStrictEqual([1]);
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
    it("should merge display properties without changing the model", () => {
      const cm = new QColumnModel({ columns });
      const next = cm.with({
        name: { display: { label: "Product name", hidden: true } },
        price: { display: { align: "right" } },
      });

      expect(next.getColumn("name")).toStrictEqual({
        id: "name",
        type: { kind: "string", maxLength: 50 },
        display: { label: "Product name", hidden: true },
      });
      expect(next.getColumn("price")?.display?.align).toBe("right");
      expect(next.getColumn("id")).toStrictEqual(columns[0]);
      // the original is untouched
      expect(cm.getColumn("name")?.display?.label).toBe("Name");
      expect(next.ids()).toStrictEqual(cm.ids());
    });

    it("should preserve existing display hints when merging a patch", () => {
      const cm = QColumnModel.from([
        {
          id: "name",
          type: "string",
          display: { label: "Name", hidden: false, width: 180 },
        },
      ]);

      const next = cm.with({ name: { display: { hidden: true } } });

      expect(next.getColumn("name")?.display).toStrictEqual({
        label: "Name",
        hidden: true,
        width: 180,
      });
      expect(cm.getColumn("name")?.display?.hidden).toBe(false);
    });

    it("should clear display hints when explicitly set to undefined", () => {
      const cm = QColumnModel.from([
        { id: "name", type: "string", display: { label: "Name" } },
      ]);

      expect(
        cm.with({ name: { display: undefined } }).getColumn("name")
      ).toStrictEqual({ id: "name", type: { kind: "string" } });
    });

    it("should throw on an unknown column", () => {
      expect(() =>
        new QColumnModel({ columns }).with({
          nope: { display: { label: "x" } },
        })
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
    [{ kind: "number", nonFinite: "string" }, "unknown"],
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

describe("column copy", () => {
  it("should copy a column that is a class instance", () => {
    class Column {
      id = "a";
      type: QColumnType = { kind: "string" };
    }
    const column = new Column();
    const model = new QColumnModel({ columns: [column] });
    column.id = "b";

    expect(model.ids()).toStrictEqual(["a"]);
    expect(model.getColumn("a")?.id).toBe("a");
    expect(model.getColumn("b")).toBeNull();
  });
});

describe("deep readonly types", () => {
  it("should not allow to modify an exposed column", () => {
    const cm = QColumnModel.from([{ id: "a", type: "string" }]);
    const column = cm.getColumn("a")!;

    expect(() => {
      // @ts-expect-error -- the type of a column is readonly
      column.type.kind = "number";
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error -- the id is readonly
      column.id = "b";
    }).toThrow(TypeError);
    expect(cm.getColumn("a")?.type).toStrictEqual({ kind: "string" });
  });
});

describe("column getters", () => {
  it("should copy the properties exposed by getters", () => {
    class Column {
      readonly #values = {
        id: "a",
        nullable: true,
        type: { kind: "string" } as QColumnType,
      };
      get id() {
        return this.#values.id;
      }
      get type(): QColumnType {
        return this.#values.type;
      }
      get nullable() {
        return this.#values.nullable;
      }
    }
    const model = new QColumnModel({ columns: [new Column()] });

    expect(model.columns).toStrictEqual([
      { id: "a", type: { kind: "string" }, nullable: true },
    ]);
    expect(model.ids()).toStrictEqual(["a"]);
  });

  it("should copy getter-backed definitions in from()", () => {
    class Column {
      readonly #columnId = "a";
      readonly #columnType = "string" as const;

      get id() {
        return this.#columnId;
      }
      get type() {
        return this.#columnType;
      }
    }

    const model = QColumnModel.from([new Column()]);

    expect(model.ids()).toStrictEqual(["a"]);
    expect(model.getColumn("a")?.type).toStrictEqual({ kind: "string" });
  });
});

describe("with() identity", () => {
  it("should not rename a column with a loosely typed patch", () => {
    const model = new QColumnModel({ columns });
    const patch = { id: "renamed", display: { label: "X" } };
    const next = model.with({ name: patch });

    expect(next.ids()).toStrictEqual(["id", "name", "price"]);
    expect(next.getColumn("name")?.display?.label).toBe("X");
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

  it("should preserve recursive type graphs", () => {
    const fields: Record<string, QColumnType> = {};
    const recursiveType: QColumnType = { kind: "object", fields };
    fields.self = recursiveType;
    const recursiveModel = QColumnModel.from([
      { id: "recursive", type: recursiveType },
    ]);

    const next = recursiveModel.withRepresentations({});

    expect(next.getColumn("recursive")?.type.kind).toBe("object");

    const transformedType = next.getColumn("recursive")!.type;

    expect(
      (transformedType as Extract<QColumnType, { kind: "object" }>).fields.self
    ).toBe(transformedType);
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
    expect(getColumnJsType({ kind: "json", as: "string" })).toBe("string");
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

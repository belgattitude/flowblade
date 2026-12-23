import { describe, expect, it } from "vitest";

import { Table } from "./table.ts";

describe(Table, () => {
  it("should quote only the names that need it, when asked", () => {
    const names = { name: "users", schema: "order", database: 'my-"db' };

    expect(new Table({ ...names, quoted: true }).getFullName()).toBe(
      '"my-""db"."order".users'
    );
    expect(new Table(names).getFullName()).toBe('my-"db.order.users');
    expect(
      new Table({ name: "Show", schema: "row", quoted: true }).getFullName()
    ).toBe('row."Show"');
  });

  it("should keep the quotes in another database or schema", () => {
    const table = new Table({ name: "users", quoted: true });

    expect(table.getFullName()).toBe("users");
    expect(table.withDatabase("my-db").withSchema("main").getFullName()).toBe(
      '"my-db".main.users'
    );
  });
});

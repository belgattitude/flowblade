import { describe, expect, it } from "vitest";

import { getKnexColumns } from "./get-knex-columns.ts";

describe("getKnexColumns", () => {
  it("should read the response of each driver", () => {
    const fields = [{ name: "id" }];

    expect(getKnexColumns("postgres", { rows: [], fields })).toStrictEqual({
      database: "postgres",
      columns: fields,
    });
    expect(getKnexColumns("mysql", [[], fields])).toStrictEqual({
      database: "mysql",
      columns: fields,
    });

    const metadata = { colName: "id", type: { name: "Int" } };

    expect(getKnexColumns("mssql", [[{ metadata, value: 1 }]])).toStrictEqual({
      database: "mssql",
      columns: [metadata],
    });
  });

  it.for([
    ["postgres", undefined],
    // several statements
    ["postgres", [{ fields: [] }, { fields: [] }]],
    // a write
    ["mysql", [{ affectedRows: 1 }, undefined]],
    // no row
    ["mssql", []],
    ["sqlite", [{ id: 1 }]],
    // rows as arrays
    ["sqlite", [[{ metadata: { colName: "id" } }]]],
    [undefined, [{ id: 1 }]],
  ] as const)("should have none for %s: %o", ([database, response]) => {
    expect(getKnexColumns(database, response)).toBeUndefined();
  });
});

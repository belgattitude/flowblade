// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { CsvSchema } from "./csv-schema.ts";

describe("CsvSchema", () => {
  const columns = { code: "VARCHAR", "the price": "DOUBLE" };

  it("keeps all the columns by default", () => {
    const schema = new CsvSchema({ columns });

    expect(schema.columnNames).toStrictEqual(["code", "the price"]);
    expect(schema.outputNames).toStrictEqual(["code", "the price"]);
    expect(schema.toSelectSql()).toBe(`"code", "the price"`);
    expect(schema.format).toStrictEqual({
      delimiter: ",",
      quote: '"',
      escape: '"',
      newLine: "\n",
    });
  });

  it("selects columns and expressions", () => {
    const schema = new CsvSchema({
      columns,
      select: [{ name: "price", sql: `round("the price", 2)` }, "code"],
    });

    expect(schema.outputNames).toStrictEqual(["price", "code"]);
    expect(schema.toSelectSql()).toBe(
      `round("the price", 2) AS "price", "code"`
    );
  });

  it("rejects an unknown column in select", () => {
    expect(() => new CsvSchema({ columns, select: ["code", "nope"] })).toThrow(
      "Unknown column in select: nope"
    );
  });

  it("rejects a schema without column", () => {
    expect(() => new CsvSchema({ columns: {} })).toThrow(
      "A csv schema needs at least one column"
    );
  });

  describe("header", () => {
    let dir: string;

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "csv-schema-"));
    });

    afterEach(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    const write = (content: string): string => {
      const file = path.join(dir, "data.csv");
      fs.writeFileSync(file, content);
      return file;
    };

    it("reads the header with the line terminator, without BOM and quotes", () => {
      const schema = new CsvSchema({ columns });
      const file = write(`\uFEFFcode,"the price"\r\n1,2\r\n`);

      // read as \n terminated, the last name keeps its \r
      expect(schema.readHeader(file)).toStrictEqual(["code", `"the price"\r`]);
      expect(
        new CsvSchema({ columns, format: { newLine: "\r\n" } }).readHeader(file)
      ).toStrictEqual(["code", "the price"]);
    });

    it("reads a header longer than a chunk", () => {
      const many = Object.fromEntries(
        Array.from({ length: 10_000 }, (_, i) => [`column_${i}`, "VARCHAR"])
      );
      const schema = new CsvSchema({ columns: many });
      const file = write(`${Object.keys(many).join(",")}\n`);

      expect(() => schema.assertHeader(file)).not.toThrow();
    });

    it("rejects a header that isn't the columns", () => {
      const schema = new CsvSchema({ columns });
      const file = write("code,the price,added\n1,2,3\n");

      expect(() => schema.assertHeader(file)).toThrow(
        /doesn't match the schema:\n {2}expected: code,the price\n {2}got: {6}code,the price,added/
      );
    });
  });
});

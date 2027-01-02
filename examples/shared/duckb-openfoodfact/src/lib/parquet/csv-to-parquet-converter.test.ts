// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { DuckDBInstance } from "@duckdb/node-api";

import { CsvSchema } from "./csv-schema.ts";
import { CsvToParquetConverter } from "./csv-to-parquet-converter.ts";

const csv = [
  "gtin,name,price,updated,pages,empty",
  "0700890909024,Lamp,25.599999999999998,2026-04-12,32.0,",
  "3700443535165,Stickers,2.33,2026-04-13,141 p.,",
  `0000000000017,"O'Brien, ""the"" book",1,2026-04-14,environ 150,`,
].join("\n");

const schema = new CsvSchema({
  columns: {
    gtin: "VARCHAR",
    name: "VARCHAR",
    price: "DECIMAL(18,2)",
    updated: "DATE",
    pages: "VARCHAR",
    empty: "VARCHAR",
  },
  select: [
    "gtin",
    "name",
    "price",
    "updated",
    {
      name: "pages",
      sql: String.raw`TRY_CAST(regexp_extract(pages, '^(\d+)(\.0)?\s*(p|pp|pages)?\.?$', 1) AS INTEGER)`,
    },
  ],
});

/** Runs a query on a Parquet file */
const queryParquet = async (sql: string) => {
  using instance = await DuckDBInstance.create(":memory:");
  using connection = await instance.connect();
  const reader = await connection.runAndReadAll(sql);
  return reader.getRowObjectsJson();
};

describe("CsvToParquetConverter", () => {
  let dir: string;
  let csvFile: string;
  let parquetFile: string;
  let converter: CsvToParquetConverter;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "csv-to-parquet-"));
    csvFile = path.join(dir, "data.csv");
    parquetFile = path.join(dir, "data.parquet");
    fs.writeFileSync(csvFile, csv);
    converter = await CsvToParquetConverter.create({ threads: 1 });
  });

  afterEach(() => {
    converter.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("converts a csv with the types and the columns of the schema", async () => {
    const result = await converter.convert(csvFile, parquetFile, { schema });

    expect(result).toMatchObject({ path: parquetFile, rows: 3 });
    expect(result.size).toBeGreaterThan(0);
    expect(fs.existsSync(`${parquetFile}.part`)).toBe(false);
    await expect(
      queryParquet(
        `SELECT column_name, column_type FROM (DESCRIBE FROM '${parquetFile}')`
      )
    ).resolves.toStrictEqual([
      { column_name: "gtin", column_type: "VARCHAR" },
      { column_name: "name", column_type: "VARCHAR" },
      { column_name: "price", column_type: "DECIMAL(18,2)" },
      { column_name: "updated", column_type: "DATE" },
      { column_name: "pages", column_type: "INTEGER" },
    ]);
    await expect(
      queryParquet(`FROM '${parquetFile}' ORDER BY updated`)
    ).resolves.toStrictEqual([
      {
        gtin: "0700890909024",
        name: "Lamp",
        price: "25.60",
        updated: "2026-04-12",
        pages: 32,
      },
      {
        gtin: "3700443535165",
        name: "Stickers",
        price: "2.33",
        updated: "2026-04-13",
        pages: 141,
      },
      {
        gtin: "0000000000017",
        name: `O'Brien, "the" book`,
        price: "1.00",
        updated: "2026-04-14",
        pages: null,
      },
    ]);
  });

  it("writes a Parquet v2 file compressed with zstd", async () => {
    await converter.convert(csvFile, parquetFile, { schema });

    await expect(
      queryParquet(
        `SELECT format_version FROM parquet_file_metadata('${parquetFile}')`
      )
    ).resolves.toStrictEqual([{ format_version: "2" }]);
    await expect(
      queryParquet(
        `SELECT DISTINCT compression FROM parquet_metadata('${parquetFile}')`
      )
    ).resolves.toStrictEqual([{ compression: "ZSTD" }]);
  });

  it("rejects a value that doesn't fit its type, keeping the previous file", async () => {
    fs.writeFileSync(parquetFile, "previous");
    const strict = new CsvSchema({
      columns: { ...schema.columns, pages: "INTEGER" },
    });

    await expect(
      converter.convert(csvFile, parquetFile, { schema: strict })
    ).rejects.toThrow(
      /Could not convert string "32.0" to 'INT32'|Conversion Error/
    );
    expect(fs.readFileSync(parquetFile, "utf8")).toBe("previous");
    expect(fs.existsSync(`${parquetFile}.part`)).toBe(false);
  });

  it("rejects a line with more columns than the schema", async () => {
    fs.appendFileSync(csvFile, "\n1,a,1,2026-01-01,1,,extra");

    await expect(
      converter.convert(csvFile, parquetFile, { schema })
    ).rejects.toThrow(/Expected Number of Columns|too many columns/i);
  });

  it("rejects a csv whose header isn't the schema", async () => {
    fs.writeFileSync(csvFile, csv.replace("price,updated", "updated,price"));

    await expect(
      converter.convert(csvFile, parquetFile, { schema })
    ).rejects.toThrow(/^The header of .+ doesn't match the schema/);
    expect(fs.existsSync(parquetFile)).toBe(false);
  });

  it("rejects a missing csv file", async () => {
    await expect(
      converter.convert(path.join(dir, "missing.csv"), parquetFile, { schema })
    ).rejects.toThrow(/^The csv file doesn't exist/);
  });

  it("only sets the compression level for zstd", () => {
    const options = { schema: new CsvSchema({ columns: { code: "VARCHAR" } }) };

    expect(
      CsvToParquetConverter.buildCopySql("a.csv", "a.parquet", {
        ...options,
        compressionLevel: 12,
      })
    ).toContain("(FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 12,");
    expect(
      CsvToParquetConverter.buildCopySql("a.csv", "a.parquet", {
        ...options,
        compression: "snappy",
      })
    ).toContain("(FORMAT parquet, COMPRESSION snappy, PARQUET_VERSION v2)");
  });

  it("builds the COPY statement", () => {
    expect(
      CsvToParquetConverter.buildCopySql("it's.csv", "out.parquet", {
        schema: new CsvSchema({
          columns: { code: "VARCHAR", price: "DOUBLE" },
          select: ["code"],
          format: { delimiter: ";", newLine: "\r\n" },
        }),
        rowGroupSize: 100_000,
      })
    ).toBe(
      [
        String.raw`COPY (SELECT "code" FROM read_csv('it''s.csv', header = true, auto_detect = false, columns = {'code': 'VARCHAR', 'price': 'DOUBLE'}, delim = ';', quote = '"', escape = '"', new_line = '\r\n', strict_mode = true, null_padding = false))`,
        "TO 'out.parquet' (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 6, PARQUET_VERSION v2, ROW_GROUP_SIZE 100000)",
      ].join("\n")
    );
  });
});

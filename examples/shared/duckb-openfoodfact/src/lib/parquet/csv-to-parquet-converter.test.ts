// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { DuckDBInstance } from "@duckdb/node-api";

import { CsvToParquetConverter } from "./csv-to-parquet-converter.ts";

const csv = [
  "gtin,name,price",
  "0700890909024,Lamp,25.9",
  "3700443535165,Stickers,2.33",
  "0000000000017,O'Brien,1",
].join("\n");

/** The rows of a Parquet file */
const readParquet = async (file: string) => {
  using instance = await DuckDBInstance.create(":memory:");
  using connection = await instance.connect();
  const reader = await connection.runAndReadAll(
    `SELECT * FROM read_parquet('${file}') ORDER BY name`
  );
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

  it("converts a csv, keeping the leading zeros of a VARCHAR column", async () => {
    const result = await converter.convert(csvFile, parquetFile, {
      columnTypes: { gtin: "VARCHAR" },
    });

    expect(result).toMatchObject({ path: parquetFile, rows: 3 });
    expect(result.size).toBeGreaterThan(0);
    expect(fs.existsSync(`${parquetFile}.part`)).toBe(false);
    await expect(readParquet(parquetFile)).resolves.toStrictEqual([
      { gtin: "0700890909024", name: "Lamp", price: 25.9 },
      { gtin: "0000000000017", name: "O'Brien", price: 1 },
      { gtin: "3700443535165", name: "Stickers", price: 2.33 },
    ]);
  });

  it("writes a Parquet v2 file compressed with zstd", async () => {
    await converter.convert(csvFile, parquetFile);

    using instance = await DuckDBInstance.create(":memory:");
    using connection = await instance.connect();
    const version = await connection.runAndReadAll(
      `SELECT format_version FROM parquet_file_metadata('${parquetFile}')`
    );
    const compressions = await connection.runAndReadAll(
      `SELECT DISTINCT compression FROM parquet_metadata('${parquetFile}')`
    );

    expect(version.getRowObjectsJson()).toStrictEqual([
      { format_version: "2" },
    ]);
    expect(compressions.getRowObjectsJson()).toStrictEqual([
      { compression: "ZSTD" },
    ]);
  });

  it("keeps the previous parquet file when the conversion fails", async () => {
    fs.writeFileSync(parquetFile, "previous");

    await expect(
      converter.convert(csvFile, parquetFile, {
        columnTypes: { name: "INTEGER" },
      })
    ).rejects.toThrow(/Conversion Error|Could not convert/);
    expect(fs.readFileSync(parquetFile, "utf8")).toBe("previous");
    expect(fs.existsSync(`${parquetFile}.part`)).toBe(false);
  });

  it("rejects a missing csv file", async () => {
    await expect(
      converter.convert(path.join(dir, "missing.csv"), parquetFile)
    ).rejects.toThrow(/^The csv file doesn't exist/);
  });

  it("builds the COPY statement with escaped values", () => {
    expect(
      CsvToParquetConverter.buildCopySql("it's.csv", "out.parquet", {
        columnTypes: { gtin: "VARCHAR" },
        sampleSize: -1,
        rowGroupSize: 100_000,
      })
    ).toBe(
      [
        "COPY (SELECT * FROM read_csv('it''s.csv', header = true, types = {'gtin': 'VARCHAR'}, sample_size = -1))",
        "TO 'out.parquet' (FORMAT parquet, COMPRESSION zstd, PARQUET_VERSION v2, ROW_GROUP_SIZE 100000)",
      ].join("\n")
    );
  });
});

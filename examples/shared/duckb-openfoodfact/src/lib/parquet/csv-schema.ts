import fs from "node:fs";

export type CsvNewLine = "\n" | "\r\n" | "\r";

export type CsvFormat = {
  /** @default "," */
  delimiter?: string;
  /** @default '"' */
  quote?: string;
  /** the character escaping a quote in a quoted value @default '"' */
  escape?: string;
  /** the line terminator @default "\n" */
  newLine?: CsvNewLine;
};

/**
 * An output column: a column of the file, kept as is, or a SQL expression
 * over the columns of the file.
 */
export type CsvOutputColumn = string | { name: string; sql: string };

export type CsvSchemaDefinition = {
  /**
   * Every column of the file, in the order of the file, with its DuckDB type,
   * ie: `{ gtin: "VARCHAR", last_updated: "DATE" }`. No type detection: a
   * value that doesn't fit its type fails the conversion.
   */
  columns: Readonly<Record<string, string>>;
  /** The columns of the Parquet file, in this order, all the columns otherwise */
  select?: readonly CsvOutputColumn[];
  format?: CsvFormat;
};

/** A SQL string literal */
export const toSqlString = (value: string): string =>
  `'${value.replaceAll("'", "''")}'`;

/** A SQL identifier */
const toSqlIdentifier = (value: string): string =>
  `"${value.replaceAll('"', '""')}"`;

/** The escaped form read_csv expects for `new_line` */
const newLineSql: Record<CsvNewLine, string> = {
  "\n": String.raw`'\n'`,
  "\r\n": String.raw`'\r\n'`,
  "\r": String.raw`'\r'`,
};

/** The first line of a file, read by chunks (the file can be huge) */
const readFirstLine = (file: string, newLine: CsvNewLine): string => {
  const fd = fs.openSync(file, "r");
  try {
    const chunk = Buffer.alloc(64 * 1024);
    let line = "";
    let position = 0;
    for (;;) {
      const bytes = fs.readSync(fd, chunk, 0, chunk.length, position);
      if (bytes === 0) {
        return line;
      }
      line += chunk.toString("utf8", 0, bytes);
      const end = line.indexOf(newLine);
      if (end !== -1) {
        return line.slice(0, end);
      }
      position += bytes;
    }
  } finally {
    fs.closeSync(fd);
  }
};

/**
 * The explicit schema of a CSV file with a header: its format, the type of
 * every column and the columns of the output. Builds the `read_csv` and
 * `SELECT` of a DuckDB query, and checks the header of a file.
 *
 * @example
 * ```typescript
 * const schema = new CsvSchema({
 *   columns: { gtin: "VARCHAR", price: "DECIMAL(18,2)", comment: "VARCHAR" },
 *   select: ["gtin", { name: "price", sql: "NULLIF(price, 0)" }],
 * });
 * schema.assertHeader("products.csv");
 * ```
 */
export class CsvSchema {
  readonly columns: Readonly<Record<string, string>>;
  readonly select: readonly CsvOutputColumn[];
  readonly format: Readonly<Required<CsvFormat>>;

  constructor(definition: CsvSchemaDefinition) {
    const names = Object.keys(definition.columns);
    if (names.length === 0) {
      throw new Error("A csv schema needs at least one column");
    }
    const select = definition.select ?? names;
    const unknown = select.filter(
      (column): column is string =>
        typeof column === "string" && !names.includes(column)
    );
    if (unknown.length > 0) {
      throw new Error(`Unknown column in select: ${unknown.join(", ")}`);
    }
    this.columns = definition.columns;
    this.select = select;
    this.format = {
      delimiter: ",",
      quote: '"',
      escape: '"',
      newLine: "\n",
      ...definition.format,
    };
  }

  /** the names of the columns of the file, in order */
  get columnNames(): string[] {
    return Object.keys(this.columns);
  }

  /** the names of the columns of the output, in order */
  get outputNames(): string[] {
    return this.select.map((c) => (typeof c === "string" ? c : c.name));
  }

  /** `read_csv(...)` with the format and the columns, no detection */
  toReadCsvSql(csvFile: string): string {
    const { delimiter, quote, escape, newLine } = this.format;
    const columns = Object.entries(this.columns)
      .map(([name, type]) => `${toSqlString(name)}: ${toSqlString(type)}`)
      .join(", ");
    const options = [
      "header = true",
      "auto_detect = false",
      `columns = {${columns}}`,
      `delim = ${toSqlString(delimiter)}`,
      `quote = ${toSqlString(quote)}`,
      `escape = ${toSqlString(escape)}`,
      `new_line = ${newLineSql[newLine]}`,
      // a line with more or fewer columns fails the conversion
      "strict_mode = true",
      "null_padding = false",
    ];
    return `read_csv(${toSqlString(csvFile)}, ${options.join(", ")})`;
  }

  /** the expressions of the SELECT */
  toSelectSql(): string {
    return this.select
      .map((column) =>
        typeof column === "string"
          ? toSqlIdentifier(column)
          : `${column.sql} AS ${toSqlIdentifier(column.name)}`
      )
      .join(", ");
  }

  /** the column names of the header of a file */
  readHeader(csvFile: string): string[] {
    const { delimiter, quote, newLine } = this.format;
    return readFirstLine(csvFile, newLine)
      .replace(/^\uFEFF/u, "")
      .split(delimiter)
      .map((name) =>
        name.length >= 2 && name.startsWith(quote) && name.endsWith(quote)
          ? name.slice(1, -1)
          : name
      );
  }

  /**
   * @throws {Error} when the header of the file isn't the columns of the
   * schema: the types would go to the wrong columns
   */
  assertHeader(csvFile: string): void {
    const header = this.readHeader(csvFile);
    const expected = this.columnNames;
    if (header.join("\n") !== expected.join("\n")) {
      throw new Error(
        `The header of ${csvFile} doesn't match the schema:\n  expected: ${expected.join(",")}\n  got:      ${header.join(",")}`
      );
    }
  }
}

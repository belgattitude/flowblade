import type { QColumnType } from "../q-column-type";
import type { DriverColumn } from "./driver-column";

/** `fields` of a result of `mysql2`, or `mysql`. */
export type MysqlField = {
  name: string;
  /** Code of the type, `type` in `mysql` */
  columnType?: number;
  type?: number;
  /** In bytes, `length` in `mysql` */
  columnLength?: number;
  length?: number;
  decimals?: number;
  flags?: number | readonly string[];
  /** Id of the collation, `charsetNr` in `mysql` */
  characterSet?: number;
  charsetNr?: number;
  /** MariaDB: the type of the uuid, inet... sent as strings */
  extendedTypeName?: string;
  /** MariaDB: "json", sent as a text */
  extendedFormat?: string;
};

const UNSIGNED_FLAG = 32;
const BINARY_COLLATION = 63;

const integer = { kind: "number", integer: true } as const;
const number = { kind: "number" } as const;
const datetime = { kind: "datetime", as: "date" } as const;
const date = { kind: "date", as: "date" } as const;
const json = { kind: "json", as: "object" } as const;
const decimal = { kind: "decimal" } as const;

const types: Readonly<Partial<Record<number, readonly [string, QColumnType]>>> =
  {
    0: ["decimal", decimal],
    1: ["tinyint", integer],
    2: ["smallint", integer],
    3: ["int", integer],
    4: ["float", number],
    5: ["double", number],
    7: ["timestamp", datetime],
    // a number for mysql2, rounded above 2^53 without `supportBigNumbers`
    8: ["bigint", { kind: "bigint", as: "number" }],
    9: ["mediumint", integer],
    10: ["date", date],
    11: ["time", { kind: "time" }],
    12: ["datetime", datetime],
    13: ["year", integer],
    14: ["date", date],
    16: ["bit", { kind: "binary", as: "bytes" }],
    17: ["timestamp", datetime],
    18: ["datetime", datetime],
    19: ["time", { kind: "time" }],
    245: ["json", json],
    246: ["decimal", decimal],
  };

/** Sent as strings or bytes, according to the collation. */
const textTypes: Readonly<Partial<Record<number, readonly [string, string]>>> =
  {
    15: ["varchar", "varbinary"],
    249: ["tinytext", "tinyblob"],
    250: ["mediumtext", "mediumblob"],
    251: ["longtext", "longblob"],
    252: ["text", "blob"],
    253: ["varchar", "varbinary"],
    254: ["char", "binary"],
  };

const getType = (
  field: MysqlField,
  typeId: number
): readonly [string, QColumnType] => {
  if (field.extendedFormat === "json") {
    return ["json", json];
  }
  if (field.extendedTypeName !== undefined) {
    const { extendedTypeName: name } = field;
    if (name === "uuid") {
      return [name, { kind: "uuid" }];
    }
    return [
      name,
      { kind: name === "inet4" || name === "inet6" ? "string" : "unknown" },
    ];
  }
  const text = textTypes[typeId];
  if (text !== undefined) {
    return (field.characterSet ?? field.charsetNr) === BINARY_COLLATION
      ? [text[1], { kind: "binary", as: "bytes" }]
      : [text[0], { kind: "string" }];
  }
  const [name, type] = types[typeId] ?? ["unknown", { kind: "unknown" }];
  const { decimals: scale, flags = 0 } = field;
  const length = field.columnLength ?? field.length;
  if (
    type.kind !== "decimal" ||
    length === undefined ||
    scale === undefined ||
    typeof flags !== "number"
  ) {
    return [name, type];
  }
  // the length also counts the sign and the decimal point
  const signLength = Math.floor(flags / UNSIGNED_FLAG) % 2 === 1 ? 0 : 1;
  const precision = length - signLength - (scale > 0 ? 1 : 0);
  return [`${name}(${precision},${scale})`, { ...type, precision, scale }];
};

/**
 * The columns of a result of `mysql2` (MySQL, MariaDB). A `boolean` is a
 * `tinyint`, and an enum a string: the drivers don't tell them apart.
 */
export const fromMysqlFields = (
  fields: readonly MysqlField[]
): DriverColumn[] =>
  fields.map((field) => {
    const typeId = field.columnType ?? field.type ?? -1;
    const [sqlType, type] = getType(field, typeId);
    return { name: field.name, type, sqlType, typeId };
  });

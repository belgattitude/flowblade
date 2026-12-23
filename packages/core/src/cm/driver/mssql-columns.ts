import type { QColumnType } from "../q-column-type";
import type { DriverColumn } from "./driver-column";

/** Metadata of a column of `tedious`. */
export type MssqlColumn = {
  colName: string;
  type: { name: string; id?: number };
  /** In bytes */
  dataLength?: number | undefined;
  precision?: number | undefined;
  scale?: number | undefined;
  flags?: number;
};

const NULLABLE_FLAG = 1;
/** Length of the `max` types. */
const MAX_LENGTH = 65_535;

const string = { kind: "string" } as const;
const integer = { kind: "number", integer: true } as const;
const number = { kind: "number" } as const;
const datetime = { kind: "datetime", as: "date" } as const;
const binary = { kind: "binary", as: "bytes" } as const;

const types: Readonly<Partial<Record<string, readonly [string, QColumnType]>>> =
  {
    BigInt: ["bigint", { kind: "bigint" }],
    Binary: ["binary", binary],
    Bit: ["bit", { kind: "boolean" }],
    BitN: ["bit", { kind: "boolean" }],
    Date: ["date", { kind: "date", as: "date" }],
    DateTime: ["datetime", datetime],
    DateTime2: ["datetime2", datetime],
    DateTimeOffset: [
      "datetimeoffset",
      { kind: "datetime", timezone: true, as: "date" },
    ],
    Float: ["float", number],
    Image: ["image", binary],
    Int: ["int", integer],
    NText: ["ntext", string],
    Real: ["real", number],
    SmallDateTime: ["smalldatetime", datetime],
    SmallInt: ["smallint", integer],
    Text: ["text", string],
    Time: ["time", { kind: "time", as: "date" }],
    TinyInt: ["tinyint", integer],
    UniqueIdentifier: ["uniqueidentifier", { kind: "uuid" }],
    VarBinary: ["varbinary", binary],
    Xml: ["xml", string],
  };

/** The nullable numbers and dates have one type, whatever their size. */
const typesBySize: Readonly<
  Partial<Record<string, Readonly<Partial<Record<number, string>>>>>
> = {
  IntN: { 1: "TinyInt", 2: "SmallInt", 4: "Int", 8: "BigInt" },
  FloatN: { 4: "Real", 8: "Float" },
  DateTimeN: { 4: "SmallDateTime", 8: "DateTime" },
};

const charTypes: Readonly<
  Partial<Record<string, { sqlType: string; bytes: number }>>
> = {
  Char: { sqlType: "char", bytes: 1 },
  NChar: { sqlType: "nchar", bytes: 2 },
  NVarChar: { sqlType: "nvarchar", bytes: 2 },
  VarChar: { sqlType: "varchar", bytes: 1 },
};

const getType = (column: MssqlColumn): readonly [string, QColumnType] => {
  const { dataLength, precision, scale } = column;
  const { name } = column.type;
  const charType = charTypes[name];
  if (charType !== undefined) {
    if (dataLength === undefined || dataLength >= MAX_LENGTH) {
      return [`${charType.sqlType}(max)`, string];
    }
    const maxLength = dataLength / charType.bytes;
    return [`${charType.sqlType}(${maxLength})`, { kind: "string", maxLength }];
  }
  if (name.startsWith("Numeric") || name.startsWith("Decimal")) {
    return [
      `decimal(${precision},${scale})`,
      {
        kind: "decimal",
        ...(precision === undefined ? {} : { precision }),
        ...(scale === undefined ? {} : { scale }),
        as: "number",
      },
    ];
  }
  if (name === "SmallMoney" || (name === "MoneyN" && dataLength === 4)) {
    return [
      "smallmoney",
      { kind: "decimal", precision: 10, scale: 4, as: "number" },
    ];
  }
  if (name === "Money" || name === "MoneyN") {
    return [
      "money",
      { kind: "decimal", precision: 19, scale: 4, as: "number" },
    ];
  }
  const sizedName = typesBySize[name]?.[dataLength ?? -1] ?? name;
  return types[sizedName] ?? [name, { kind: "unknown" }];
};

/**
 * The columns of a result of `tedious`. SQL Server tells whether a column can
 * be null, also after an outer join.
 */
export const fromMssqlColumns = (
  columns: readonly MssqlColumn[]
): DriverColumn[] =>
  columns.map((column) => {
    const [sqlType, type] = getType(column);
    const { flags = 0 } = column;
    return {
      name: column.colName,
      type,
      ...(flags % 2 === NULLABLE_FLAG ? { nullable: true as const } : {}),
      sqlType,
      ...(column.type.id === undefined ? {} : { typeId: column.type.id }),
    };
  });

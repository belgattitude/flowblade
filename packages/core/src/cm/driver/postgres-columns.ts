import type { QColumnType } from "../q-column-type";
import type { DriverColumn } from "./driver-column";

/** `fields` of a result of `pg`. */
export type PostgresField = {
  name: string;
  /** Oid of the type */
  dataTypeID: number;
  /** Length or precision of the type, -1 when it has none */
  dataTypeModifier?: number;
};

const string = { kind: "string" } as const;
const integer = { kind: "number", integer: true } as const;
const number = { kind: "number" } as const;
const json = { kind: "json", as: "object" } as const;
const unknown = { kind: "unknown" } as const;

/** The types delivered by `pg` with its default parsers, by oid. */
const types: Readonly<Partial<Record<number, readonly [string, QColumnType]>>> =
  {
    16: ["bool", { kind: "boolean" }],
    17: ["bytea", { kind: "binary", as: "bytes" }],
    18: ["char", string],
    19: ["name", string],
    20: ["int8", { kind: "bigint" }],
    21: ["int2", integer],
    23: ["int4", integer],
    25: ["text", string],
    26: ["oid", integer],
    114: ["json", json],
    142: ["xml", string],
    650: ["cidr", string],
    700: ["float4", number],
    701: ["float8", number],
    774: ["macaddr8", string],
    // a formatted string, in the currency of the server
    790: ["money", string],
    829: ["macaddr", string],
    869: ["inet", string],
    1042: ["bpchar", string],
    1043: ["varchar", string],
    1082: ["date", { kind: "date", as: "date" }],
    1083: ["time", { kind: "time" }],
    1114: ["timestamp", { kind: "datetime", as: "date" }],
    1184: ["timestamptz", { kind: "datetime", timezone: true, as: "date" }],
    1186: ["interval", { kind: "interval" }],
    1266: ["timetz", { kind: "time", timezone: true }],
    1560: ["bit", string],
    1562: ["varbit", string],
    1700: ["numeric", { kind: "decimal" }],
    2950: ["uuid", { kind: "uuid" }],
    3614: ["tsvector", string],
    3802: ["jsonb", json],
  };

/** Oid of the items of the array types. */
const arrayItems: Readonly<Partial<Record<number, number>>> = {
  199: 114,
  651: 650,
  1000: 16,
  1001: 17,
  1005: 21,
  1007: 23,
  1009: 25,
  1014: 1042,
  1015: 1043,
  1016: 20,
  1021: 700,
  1022: 701,
  1028: 26,
  1040: 829,
  1041: 869,
  1115: 1114,
  1182: 1082,
  1183: 1083,
  1185: 1184,
  1187: 1186,
  1231: 1700,
  1270: 1266,
  2951: 2950,
  3807: 3802,
};

/** The modifier holds the size of its own header. */
const HEADER_SIZE = 4;

const getType = (
  oid: number,
  modifier: number
): readonly [string, QColumnType] => {
  const itemOid = arrayItems[oid];
  if (itemOid !== undefined) {
    const [sqlType, item] = getType(itemOid, modifier);
    return [
      `${sqlType}[]`,
      {
        kind: "array",
        // pg parses the items of a numeric[], not a numeric
        item: item.kind === "decimal" ? { ...item, as: "number" } : item,
      },
    ];
  }
  const [name, type] = types[oid] ?? ["unknown", unknown];
  const size = modifier - HEADER_SIZE;
  if (size < 0) {
    return [name, type];
  }
  if (type.kind === "decimal") {
    // the scale is a signed integer of 11 bits
    const precision = Math.floor(size / 65_536);
    const rawScale = size % 2048;
    const scale = rawScale < 1024 ? rawScale : rawScale - 2048;
    return [`${name}(${precision},${scale})`, { ...type, precision, scale }];
  }
  return name === "varchar" || name === "bpchar"
    ? [`${name}(${size})`, { kind: "string", maxLength: size }]
    : [name, type];
};

/**
 * The columns of a result of `pg`. The types created in the database (enum,
 * extension) are unknown: only their oid is delivered.
 */
export const fromPostgresFields = (
  fields: readonly PostgresField[]
): DriverColumn[] =>
  fields.map(({ name, dataTypeID, dataTypeModifier = -1 }) => {
    const [sqlType, type] = getType(dataTypeID, dataTypeModifier);
    return { name, type, sqlType, typeId: dataTypeID };
  });

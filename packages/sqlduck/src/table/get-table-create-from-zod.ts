import {
  BIGINT,
  BOOLEAN,
  DATE,
  DOUBLE,
  DuckDBDecimalType,
  DuckDBListType,
  ENUM,
  FLOAT,
  HUGEINT,
  INTEGER,
  LIST,
  TIMESTAMP,
  TIMESTAMP_MS,
  UBIGINT,
  UUID,
  VARCHAR,
  VARIANT,
} from "@duckdb/node-api";
import type { DuckDBType } from "@duckdb/node-api";

import type { Table } from "../objects/table.ts";
import type { TableSchemaZod } from "../validation/zod/index.ts";
import { getDuckdbNumberColumnType } from "./get-duckdb-number-column-type.ts";

type ColumnDDL = {
  name: string;
  duckdbType: DuckDBType;
  constraint?: "NOT NULL" | "PRIMARY KEY";
  duckdbCollate?: string;
};

export type TableCreateOptions = {
  create?: "CREATE" | "CREATE_OR_REPLACE" | "IF_NOT_EXISTS";
};

export type DuckdbColumnTypeMap<TKeys extends string> = Map<TKeys, DuckDBType>;

export type TableCreateFromZodResult<TSchema extends TableSchemaZod> = {
  ddl: string;
  columnTypes: DuckdbColumnTypeMap<
    Exclude<keyof TSchema["shape"], symbol | number>
  >;
};

export type GetTableCreateFromZodParams<out TSchema extends TableSchemaZod> = {
  table: Table;
  schema: TSchema;
  options?: TableCreateOptions;
};

const createOptions = {
  CREATE: "CREATE TABLE",
  CREATE_OR_REPLACE: "CREATE OR REPLACE TABLE",
  IF_NOT_EXISTS: "CREATE TABLE IF NOT EXISTS",
} as const satisfies Record<NonNullable<TableCreateOptions["create"]>, string>;

const duckDbTypes = [
  ["VARCHAR", VARCHAR],
  ["BIGINT", BIGINT],
  ["UBIGINT", UBIGINT],
  ["HUGEINT", HUGEINT],
  ["TIMESTAMP", TIMESTAMP],
  ["TIMESTAMP_MS", TIMESTAMP_MS],
  ["UUID", UUID],
  ["VARIANT", VARIANT],
  ["BOOLEAN", BOOLEAN],
  ["INTEGER", INTEGER],
  ["DOUBLE", DOUBLE],
  ["FLOAT", FLOAT],
  ["DATE", DATE],
  // to get the proper type, we just instanciate the default
  ["DECIMAL", new DuckDBDecimalType(18, 3)],
  // Arrays
  ["VARCHAR[]", new DuckDBListType(VARCHAR)],
  ["INTEGER[]", new DuckDBListType(INTEGER)],
  ["BOOLEAN[]", new DuckDBListType(BOOLEAN)],
  ["BIGINT[]", new DuckDBListType(BIGINT)],
  ["UBIGINT[]", new DuckDBListType(UBIGINT)],
  ["UUID[]", new DuckDBListType(UUID)],
  ["DATE[]", new DuckDBListType(DATE)],
  ["TIMESTAMP[]", new DuckDBListType(TIMESTAMP)],
  ["TIMESTAMP_MS[]", new DuckDBListType(TIMESTAMP_MS)],
  ["DOUBLE[]", new DuckDBListType(DOUBLE)],
  ["FLOAT[]", new DuckDBListType(FLOAT)],
] as const satisfies [string, DuckDBType][];

export type SupportedCustomDuckDbTypes =
  | (typeof duckDbTypes)[number][0]
  | `DECIMAL(${number},${number})`
  | `DECIMAL(${number}, ${number})`;

const duckDbTypesMap = new Map<string, DuckDBType>(duckDbTypes);

const decimalTypeRegexp = /^DECIMAL\(\s*(\d+)\s*,\s*(\d+)\s*\)$/i;

/**
 * Resolve a custom duckdbType (ie: 'UUID', 'DECIMAL(10,2)') to its DuckDBType,
 * returns undefined when not supported.
 *
 * @throws {Error} when a DECIMAL width isn't between 1 and 38 or its scale exceeds its width
 */
const getCustomDuckDbType = (duckdbType: string): DuckDBType | undefined => {
  const decimalMatch = decimalTypeRegexp.exec(duckdbType.trim());
  if (decimalMatch === null) {
    return duckDbTypesMap.get(duckdbType);
  }
  const width = Number(decimalMatch[1]);
  const scale = Number(decimalMatch[2]);
  if (width < 1 || width > 38 || scale > width) {
    throw new Error(
      `Invalid duckdbType '${duckdbType}', DECIMAL width must be between 1 and 38 and scale must not exceed width`
    );
  }
  return new DuckDBDecimalType(width, scale);
};

// Built-in (NOCASE, NOACCENT, NFC), combined (NOCASE.NOACCENT) or ICU (en_US) collations.
// Restricted to identifier characters as the value is inlined in the DDL.
const duckdbCollateRegexp = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)*$/;

type StringFormat =
  | "date"
  | "date-time"
  | "int64"
  | "uuid"
  | "cuid"
  | "cuid2"
  | undefined;

/**
 * DuckDB type of a json schema string, from its enum members or format.
 */
const getDuckdbStringColumnType = (def: {
  format?: StringFormat;
  enum?: string[];
}): DuckDBType => {
  if (Array.isArray(def.enum)) {
    return ENUM(def.enum);
  }
  switch (def.format) {
    case "date": {
      return DATE;
    }
    case "date-time": {
      return TIMESTAMP_MS;
    }
    case "int64": {
      return BIGINT;
    }
    case "uuid": {
      return UUID;
    }
    case "cuid":
    case "cuid2":
    case undefined: {
      return VARCHAR;
    }
    // Runtime safety: zod emits other string formats (ie: email, uri...) not listed in StringFormat
    default: {
      return VARCHAR;
    }
  }
};

/**
 * Generate the CREATE TABLE DDL and the column types of a table from a zod schema.
 *
 * @throws {TypeError} when the schema has no property
 * @throws {Error} when the schema has an unrepresentable type (zod `toJSONSchema` throws)
 * @throws {Error} when a `duckdbType` isn't supported or is an invalid DECIMAL
 * @throws {Error} when a column or array item type can't be inferred
 * @throws {Error} when `duckdbCollate` is invalid or set on a non VARCHAR column
 */
export const getTableCreateFromZod = <TSchema extends TableSchemaZod>(
  params: GetTableCreateFromZodParams<TSchema>
): TableCreateFromZodResult<TSchema> => {
  const { table, schema, options } = params;
  const { create = "CREATE" } = options ?? {};
  const fqTable = table.getFullName();
  const json = schema.toJSONSchema({
    target: "openapi-3.0",
    unrepresentable: "throw",
  });
  const columns: ColumnDDL[] = [];
  if (json.properties === undefined) {
    throw new TypeError("Schema must have at least one property");
  }
  const columnTypesMap = new Map<
    Exclude<keyof TSchema["shape"], symbol | number>,
    DuckDBType
  >();
  for (const [columnName, def] of Object.entries(json.properties) as [
    columnName: string,
    def: {
      type: "number" | "integer" | "string" | "boolean" | "array";
      nullable: boolean | undefined;
      format: StringFormat;
      primaryKey: boolean | undefined;
      minimum?: number;
      maximum?: number;
      multipleOf?: number;
      enum?: string[];
      duckdbType?: string;
      duckdbCollate?: string;
      // only when type is array
      items?: {
        type: "string" | "boolean" | "number" | "integer";
        // only for string
        enum?: string[];
        format?: StringFormat;
        // only for integer
        minimum?: number;
        maximum?: number;
        multipleOf?: number;
      };
    },
  ][]) {
    const {
      type,
      duckdbType,
      duckdbCollate,
      nullable,
      primaryKey,
      minimum,
      maximum,
      multipleOf,
    } = def;

    const c: Partial<ColumnDDL> = {
      name: columnName,
    } satisfies Partial<ColumnDDL>;

    const customDuckDbType =
      duckdbType === undefined ? undefined : getCustomDuckDbType(duckdbType);
    if (duckdbType !== undefined && customDuckDbType === undefined) {
      throw new Error(
        `The provided "duckdbType: '${duckdbType}'" for '${columnName}' isn't currently supported - ${JSON.stringify(def)}`
      );
    }

    if (customDuckDbType === undefined) {
      switch (type) {
        case "array": {
          switch (def?.items?.type) {
            case "string": {
              c.duckdbType = LIST(getDuckdbStringColumnType(def.items));
              break;
            }
            case "integer": {
              c.duckdbType = LIST(
                getDuckdbNumberColumnType({
                  minimum: def?.items?.minimum,
                  maximum: def?.items?.maximum,
                })
              );
              break;
            }
            case "number": {
              c.duckdbType = LIST(
                getDuckdbNumberColumnType({
                  minimum: def?.items?.minimum,
                  maximum: def?.items?.maximum,
                  multipleOf: def?.items?.multipleOf,
                })
              );
              break;
            }
            case "boolean": {
              c.duckdbType = LIST(BOOLEAN);
              break;
            }
            case undefined: {
              throw new Error(
                `The inferred duckdb array for '${columnName}' is not supported - ${JSON.stringify(def)}`
              );
            }
            // Runtime safety for items types not listed in the json schema typings
            default: {
              throw new Error(
                `The inferred duckdb array for '${columnName}' is not supported - ${JSON.stringify(def)}`
              );
            }
          }
          break;
        }
        case "string": {
          c.duckdbType = getDuckdbStringColumnType(def);
          break;
        }
        case "number": {
          c.duckdbType = getDuckdbNumberColumnType({
            minimum,
            maximum,
            multipleOf,
          });
          break;
        }
        // special case for z.int32()
        case "integer": {
          c.duckdbType = getDuckdbNumberColumnType({ minimum, maximum });
          break;
        }
        case "boolean": {
          c.duckdbType = BOOLEAN;
          break;
        }
        default: {
          throw new Error(
            `Cannot guess '${columnName}' type - ${JSON.stringify(def)}`
          );
        }
      }
    } else {
      c.duckdbType = customDuckDbType;
    }
    if (duckdbCollate !== undefined) {
      if (
        typeof duckdbCollate !== "string" ||
        !duckdbCollateRegexp.test(duckdbCollate)
      ) {
        throw new Error(
          `Invalid duckdbCollate '${duckdbCollate}' for '${columnName}', expected a collation name (ie: 'NOCASE', 'NOCASE.NOACCENT', 'en_US')`
        );
      }
      if (c.duckdbType.toString() !== "VARCHAR") {
        throw new Error(
          `The duckdbCollate '${duckdbCollate}' for '${columnName}' is only supported on VARCHAR columns, got '${c.duckdbType.toString()}'`
        );
      }
      c.duckdbCollate = duckdbCollate;
    }
    if (primaryKey === true) {
      c.constraint = "PRIMARY KEY";
    } else if (nullable !== true) {
      c.constraint = "NOT NULL";
    }
    columnTypesMap.set(
      columnName as Exclude<keyof TSchema["shape"], symbol | number>,
      c.duckdbType
    );
    columns.push(c as ColumnDDL);
  }

  const createDDL = createOptions[create];

  const ddl = [
    `${createDDL} ${fqTable} (\n`,
    columns
      .map((colDDL) => {
        const { name, duckdbType, constraint, duckdbCollate } = colDDL;
        const line = [
          name,
          duckdbType.toString(),
          duckdbCollate === undefined ? undefined : `COLLATE ${duckdbCollate}`,
          constraint,
        ]
          .filter(Boolean)
          .join(" ");
        return `  ${line}`;
      })
      .join(",\n"),
    "\n)",
  ].join("");

  return {
    ddl,
    columnTypes: columnTypesMap,
  };
};

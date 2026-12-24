/* oxlint-disable unicorn/no-useless-switch-case -- every kind is listed, to keep the switches exhaustive */
import { type QColumn, QColumnModel } from "../q-column-model";
import type { QColumnType } from "../q-column-type";
import type { DriverColumn } from "./driver-column";
import { fromMssqlColumns, type MssqlColumn } from "./mssql-columns";
import { fromMysqlFields, type MysqlField } from "./mysql-columns";
import { fromPostgresFields, type PostgresField } from "./postgres-columns";

/**
 * What a driver tells about the columns of a result.
 */
export type DriverColumns =
  | { database: "postgres"; columns: readonly PostgresField[] }
  | { database: "mysql"; columns: readonly MysqlField[] }
  | { database: "mssql"; columns: readonly MssqlColumn[] };

/** A column can start with null values: rows read to find another one. */
const MAX_ROWS_READ = 1000;

type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;

/** The representation is only set when it isn't the default one, a string. */
const withRepresentation = <T extends QColumnType & { as?: unknown }>(
  type: T,
  as: T["as"]
): T => (as === (type.as ?? "string") ? type : { ...type, as });

/**
 * The options of the driver change how the values are delivered (ie: the type
 * parsers of `pg`, `dateStrings` of `mysql2`), and only the values tell it.
 */
const withDeliveredValue = (type: QColumnType, value: unknown): QColumnType => {
  if (value === undefined || value === null) {
    return type;
  }
  const jsType = typeof value;
  switch (type.kind) {
    case "date":
    case "time":
    case "datetime": {
      if (value instanceof Date) {
        return withRepresentation(type, "date");
      }
      return jsType === "string" || jsType === "number"
        ? withRepresentation(type, jsType)
        : type;
    }
    case "bigint": {
      return jsType === "string" || jsType === "number" || jsType === "bigint"
        ? withRepresentation(type, jsType)
        : type;
    }
    case "decimal": {
      return jsType === "string" || jsType === "number" || jsType === "object"
        ? withRepresentation(type, jsType)
        : type;
    }
    case "binary": {
      return withRepresentation(type, isObject(value) ? "bytes" : "string");
    }
    case "json": {
      // a parsed json can be a string too, but not one of these
      const isText = typeof value === "string" && /^\s*[[{]/.test(value);
      return withRepresentation(type, isText ? "string" : "object");
    }
    case "array": {
      const items = Array.isArray(value) ? (value as unknown[]) : [];
      const item = items.find((candidate) => candidate !== null);
      return { ...type, item: withDeliveredValue(type.item, item) };
    }
    case "string": {
      // ie: a json text, parsed by a plugin
      return isObject(value) && !(value instanceof Uint8Array)
        ? { kind: "json", as: "object" }
        : type;
    }
    case "interval": {
      // ie: Bun.sql, or a type parser of `pg`
      return jsType === "string" ? { kind: "string" } : type;
    }
    case "boolean":
    case "enum":
    case "map":
    case "number":
    case "object":
    case "union":
    case "unknown":
    case "uuid":
    default: {
      return type;
    }
  }
};

/** The queries with several results have other values, ie: arrays of columns. */
const isColumnList = (columns: readonly unknown[]): boolean =>
  columns.length > 0 &&
  columns.every(
    (column) => isRow(column) && ("name" in column || "colName" in column)
  );

const toDriverColumns = (source: DriverColumns): DriverColumn[] => {
  switch (source.database) {
    case "postgres": {
      return fromPostgresFields(source.columns);
    }
    case "mysql": {
      return fromMysqlFields(source.columns);
    }
    case "mssql":
    default: {
      return fromMssqlColumns(source.columns);
    }
  }
};

/**
 * The name of the columns in the rows, which a plugin can rename (ie: to camel
 * case). Undefined when they can't be told.
 */
const getNamesInRows = (
  names: readonly string[],
  rows: readonly unknown[],
  isTransformed: boolean
): ReadonlyMap<string, string> | undefined => {
  const same = new Map(names.map((name) => [name, name]));
  const [row] = rows;
  if (row === undefined) {
    return isTransformed ? undefined : same;
  }
  if (!isRow(row)) {
    return undefined;
  }
  const keys = Object.keys(row);
  if (keys.length !== same.size) {
    return undefined;
  }
  if (keys.every((key) => same.has(key))) {
    return same;
  }
  // in the order of the keys of an object, where the integers come first
  const driverKeys = Object.keys(Object.fromEntries(same));
  return new Map(driverKeys.map((name, index) => [name, keys[index] ?? name]));
};

/**
 * Create the `QColumnModel` of a result from what its driver tells: the
 * `fields` of `pg` and `mysql2`, or the metadata of `tedious`. The `rows` tell
 * how the values are delivered, and the final name of the columns.
 *
 * Undefined when the names can't be told: the rows were transformed (ie: by a
 * plugin of Kysely) and there are none, or they have other columns. Undefined
 * too for a query without columns, or with several results.
 *
 * @example
 * ```typescript
 * const { fields, rows } = await client.query("SELECT id, name FROM product");
 *
 * const model = createDriverColumnModel({
 *   source: { database: "postgres", columns: fields },
 *   rows,
 * });
 * model?.getColumn("id")?.type; // { kind: "bigint", as: "string" }
 * ```
 */
export const createDriverColumnModel = (params: {
  source: DriverColumns;
  rows: readonly unknown[];
  /** Something can change the rows after the driver, ie: a plugin. */
  isTransformed?: boolean;
}): QColumnModel | undefined => {
  const { source, rows, isTransformed = false } = params;
  if (!isColumnList(source.columns)) {
    return undefined;
  }
  const driverColumns = toDriverColumns(source);
  const names = getNamesInRows(
    driverColumns.map(({ name }) => name),
    rows,
    isTransformed
  );
  if (names === undefined) {
    return undefined;
  }
  const firstRows = rows.slice(0, MAX_ROWS_READ) as Row[];
  const columns = new Map<string, QColumn>();
  // the last one wins when a name is used twice, like in the rows
  for (const { name, type, nullable, sqlType, typeId } of driverColumns) {
    const id = names.get(name) ?? name;
    const value = firstRows.find((row) => (row[id] ?? null) !== null)?.[id];
    columns.set(id, {
      id,
      type: withDeliveredValue(type, value),
      ...(nullable === undefined ? {} : { nullable }),
      source: { sqlType, ...(typeId === undefined ? {} : { typeId }) },
    });
  }
  return new QColumnModel({ columns: [...columns.values()] });
};

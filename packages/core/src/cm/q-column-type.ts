/**
 * Logical type of a column, as the values are delivered by the datasources
 * (JSON compatible): a bigint or a decimal is a string, a date a string...
 * See `getColumnJsType()` for the matching JavaScript type.
 *
 * The kinds cover what the SQL databases can return, a datasource maps its
 * native types to them (ie: `source-duckdb`), and uses `unknown` for the
 * types it doesn't know.
 *
 * @example
 * ```typescript
 * const type: QColumnType = {
 *   kind: "array",
 *   item: { kind: "object", fields: { id: { kind: "number", integer: true } } },
 * };
 * ```
 */
export type QColumnType =
  | {
      kind: "string";
      /**
       * Maximum number of characters, when the database enforces one.
       */
      maxLength?: number;
    }
  | {
      kind: "number";
      /**
       * Whether the value is always an integer (ie: INTEGER, SMALLINT).
       */
      integer?: boolean;
    }
  | { kind: "boolean" }
  /**
   * 64 bits and bigger integers, delivered as numeric strings: they don't
   * fit in a JavaScript number.
   */
  | { kind: "bigint" }
  /**
   * Exact numeric, delivered as a string (ie: "1.50") to keep the precision.
   */
  | { kind: "decimal"; precision: number; scale: number }
  | { kind: "date" }
  | {
      kind: "time";
      /**
       * Whether the value has a time zone offset.
       */
      timezone?: boolean;
    }
  | {
      kind: "datetime";
      /**
       * Whether the value has a time zone offset.
       */
      timezone?: boolean;
    }
  | { kind: "interval" }
  | { kind: "uuid" }
  | { kind: "binary" }
  | { kind: "json" }
  | { kind: "enum"; values: readonly string[] }
  | {
      kind: "array";
      item: QColumnType;
      /**
       * Number of items, for the fixed size arrays.
       */
      length?: number;
    }
  | {
      kind: "object";
      /**
       * Fields of the object (ie: an SQL struct), by name.
       */
      fields: Readonly<Record<string, QColumnType>>;
    }
  | { kind: "map"; key: QColumnType; value: QColumnType }
  | {
      kind: "union";
      /**
       * Types of the members of the union (a value holds one of them), by tag.
       */
      variants: Readonly<Record<string, QColumnType>>;
    }
  /**
   * A type the datasource can't describe, see the `source` of the column.
   */
  | { kind: "unknown" };

/**
 * Kind of a column type.
 */
export type QColumnKind = QColumnType["kind"];

/**
 * The JavaScript type of the values of a column, once delivered:
 * - "string": string, bigint and decimal (strings), dates and times, uuid,
 *   binary, enum, json (text)
 * - "number", "boolean"
 * - "array": an array of items (arrays and maps, a map being an array of
 *   `{ key, value }`)
 * - "object": an object (ie: a struct, an interval, a union `{ tag, value }`)
 * - "unknown"
 *
 * Any column can also be null, see `QColumn.nullable`.
 */
export type QColumnJsType =
  | "string"
  | "number"
  | "boolean"
  | "array"
  | "object"
  | "unknown";

const jsTypeByKind: Readonly<Record<QColumnKind, QColumnJsType>> = {
  string: "string",
  number: "number",
  boolean: "boolean",
  bigint: "string",
  decimal: "string",
  date: "string",
  time: "string",
  datetime: "string",
  uuid: "string",
  binary: "string",
  json: "string",
  enum: "string",
  interval: "object",
  object: "object",
  union: "object",
  array: "array",
  map: "array",
  unknown: "unknown",
};

/**
 * The JavaScript type of the values of a column type.
 *
 * @example
 * ```typescript
 * getColumnJsType({ kind: "bigint" }); // "string"
 * getColumnJsType({ kind: "map", key, value }); // "array"
 * ```
 */
export const getColumnJsType = (type: QColumnType): QColumnJsType =>
  jsTypeByKind[type.kind];

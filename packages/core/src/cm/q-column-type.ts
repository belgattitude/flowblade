/* oxlint-disable unicorn/no-useless-switch-case -- the kinds without representation are listed, to keep the switch exhaustive */
/**
 * How the values of a date, time or datetime column are represented: a
 * string (see `format`), a `Date` instance or a number (see `format`).
 */
export type QTemporalRepresentation = "string" | "date" | "number";

/**
 * How the values of a bigint column are represented: a numeric string, a
 * bigint or a number (when they are known to be safe integers).
 */
export type QBigintRepresentation = "string" | "bigint" | "number";

/**
 * How the values of a decimal column are represented: a string (ie: "1.50"),
 * a number or an object (ie: a decimal library instance).
 */
export type QDecimalRepresentation = "string" | "number" | "object";

/**
 * How the values of a binary column are represented: an encoded string
 * (ie: base64, hex) or bytes (`Uint8Array`, `Buffer`).
 */
export type QBinaryRepresentation = "string" | "bytes";

/**
 * How the values of a json column are represented: the JSON text or the
 * parsed value.
 */
export type QJsonRepresentation = "string" | "object";

/**
 * How the values of a map column are represented: an array of
 * `{ key, value }`, a `Map` or a plain object.
 */
export type QMapRepresentation = "array" | "map" | "object";

/**
 * Logical type of a column. The kind says what the values are (a datetime, a
 * bigint...), `as` how they are represented once delivered (a string, a
 * `Date`...): the datasources and the mappers don't always agree, set it
 * with `QColumnModel.withRepresentations()`. When `as` is unset, the first
 * representation of its type is used (ie: a string for a datetime).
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
      /**
       * Set when the datasource delivers NaN and the infinities as strings
       * ("NaN", "Infinity", "-Infinity"), because JSON can't hold them: the
       * values are then numbers, or one of these strings.
       */
      nonFinite?: "string";
    }
  | { kind: "boolean" }
  /**
   * 64 bits and bigger integers: they don't fit in a JavaScript number, so
   * they are numeric strings by default.
   */
  | { kind: "bigint"; as?: QBigintRepresentation }
  /**
   * Exact numeric, a string by default (ie: "1.50") to keep the precision.
   */
  | {
      kind: "decimal";
      /** Unset when the database has no limit (ie: a Postgres `numeric`). */
      precision?: number;
      /** Unset when the database has no limit (ie: a Postgres `numeric`). */
      scale?: number;
      as?: QDecimalRepresentation;
    }
  | {
      kind: "date";
      as?: QTemporalRepresentation;
      /**
       * Layout of the string or unit of the number, ie: "iso8601",
       * "epoch-ms", "duckdb" (ie: `2025-01-02`).
       */
      format?: string;
    }
  | {
      kind: "time";
      /**
       * Whether the value has a time zone offset.
       */
      timezone?: boolean;
      as?: QTemporalRepresentation;
      /**
       * Layout of the string or unit of the number.
       */
      format?: string;
    }
  | {
      kind: "datetime";
      /**
       * Whether the value has a time zone offset.
       */
      timezone?: boolean;
      as?: QTemporalRepresentation;
      /**
       * Layout of the string or unit of the number, ie: "iso8601",
       * "epoch-ms", "duckdb" (ie: `2025-01-02 10:11:12+00`).
       */
      format?: string;
    }
  | { kind: "interval" }
  | { kind: "uuid" }
  | { kind: "binary"; as?: QBinaryRepresentation }
  | { kind: "json"; as?: QJsonRepresentation }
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
  | {
      kind: "map";
      key: QColumnType;
      value: QColumnType;
      as?: QMapRepresentation;
    }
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
 * - "string": string, and the dates, times, bigints, decimals, binaries and
 *   json represented as a string, uuid, enum
 * - "number", "boolean", "bigint"
 * - "date": a `Date` instance
 * - "bytes": a `Uint8Array` (or `Buffer`)
 * - "array": an array (items, or a map represented as `{ key, value }` items)
 * - "object": an object (ie: a struct, an interval, a union `{ tag, value }`,
 *   a `Map`)
 * - "unknown": mixed or otherwise unknown values (ie: parsed json or numbers
 *   that can also be delivered as non-finite strings)
 *
 * Any column can also be null, see `QColumn.nullable`.
 */
export type QColumnJsType =
  | "string"
  | "number"
  | "boolean"
  | "bigint"
  | "date"
  | "bytes"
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

const jsTypeByRepresentation = {
  string: "string",
  number: "number",
  bigint: "bigint",
  date: "date",
  bytes: "bytes",
  array: "array",
  map: "object",
  object: "object",
} as const satisfies Record<string, QColumnJsType>;

/**
 * The JavaScript type of the values of a column type, according to its kind
 * and its representation (`as`).
 *
 * @example
 * ```typescript
 * getColumnJsType({ kind: "bigint" }); // "string"
 * getColumnJsType({ kind: "bigint", as: "bigint" }); // "bigint"
 * getColumnJsType({ kind: "datetime", as: "date" }); // "date"
 * getColumnJsType({ kind: "map", key, value }); // "array"
 * ```
 */
export const getColumnJsType = (type: QColumnType): QColumnJsType => {
  if (type.kind === "number" && type.nonFinite === "string") {
    return "unknown";
  }
  if ("as" in type && type.as !== undefined) {
    // json parsed is any value
    return type.kind === "json" && type.as === "object"
      ? "unknown"
      : jsTypeByRepresentation[type.as];
  }
  return jsTypeByKind[type.kind];
};

/**
 * The representation to set on the kinds having several, see
 * `withRepresentations()`: `as`, or `as` with the `format` for the dates and
 * times.
 */
export type QRepresentations = {
  date?:
    | QTemporalRepresentation
    | { as: QTemporalRepresentation; format?: string };
  time?:
    | QTemporalRepresentation
    | { as: QTemporalRepresentation; format?: string };
  datetime?:
    | QTemporalRepresentation
    | { as: QTemporalRepresentation; format?: string };
  bigint?: QBigintRepresentation;
  decimal?: QDecimalRepresentation;
  binary?: QBinaryRepresentation;
  json?: QJsonRepresentation;
  map?: QMapRepresentation;
};

/**
 * A column type with the representation of its kinds replaced, recursively
 * (ie: the dates of an array of structs). The `format` of a date, time or
 * datetime is replaced too, and removed when not set.
 *
 * @example
 * ```typescript
 * withRepresentations(
 *   { kind: "array", item: { kind: "datetime", as: "string", format: "duckdb" } },
 *   { datetime: "date" }
 * );
 * // { kind: "array", item: { kind: "datetime", as: "date" } }
 * ```
 */
export const withRepresentations = (
  type: QColumnType,
  representations: QRepresentations
): QColumnType => {
  const seen = new WeakMap<object, QColumnType>();
  const apply = (current: QColumnType): QColumnType => {
    const previous = seen.get(current);
    if (previous !== undefined) {
      return previous;
    }
    switch (current.kind) {
      case "array": {
        const result: Extract<QColumnType, { kind: "array" }> = {
          ...current,
        };
        seen.set(current, result);
        result.item = apply(current.item);
        return result;
      }
      case "object": {
        const result: Extract<QColumnType, { kind: "object" }> = {
          ...current,
          fields: {},
        };
        seen.set(current, result);
        result.fields = Object.fromEntries(
          Object.entries(current.fields).map(([name, field]) => [
            name,
            apply(field),
          ])
        );
        return result;
      }
      case "union": {
        const result: Extract<QColumnType, { kind: "union" }> = {
          ...current,
          variants: {},
        };
        seen.set(current, result);
        result.variants = Object.fromEntries(
          Object.entries(current.variants).map(([tag, variant]) => [
            tag,
            apply(variant),
          ])
        );
        return result;
      }
      case "map": {
        const result: Extract<QColumnType, { kind: "map" }> = {
          ...current,
          ...(representations.map === undefined
            ? {}
            : { as: representations.map }),
        };
        seen.set(current, result);
        result.key = apply(current.key);
        result.value = apply(current.value);
        return result;
      }
      case "date":
      case "time":
      case "datetime": {
        const override = representations[current.kind];
        if (override === undefined) {
          return current;
        }
        const { as, format } =
          typeof override === "string" ? { as: override } : override;
        const { format: _previous, ...rest } = current;
        return { ...rest, as, ...(format === undefined ? {} : { format }) };
      }
      case "bigint":
      case "decimal":
      case "binary":
      case "json": {
        const as = representations[current.kind];
        return as === undefined ? current : ({ ...current, as } as QColumnType);
      }
      case "boolean":
      case "enum":
      case "interval":
      case "number":
      case "string":
      case "unknown":
      case "uuid":
      default: {
        return current;
      }
    }
  };
  return apply(type);
};

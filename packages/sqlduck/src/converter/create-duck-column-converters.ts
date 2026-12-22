import { DuckDBStructValue, DuckDBTypeId } from "@duckdb/node-api";
import type { DuckDBType } from "@duckdb/node-api";

import { DuckValueConverter } from "./duck-value-converter.ts";
import { copyListItems, getListItems } from "./get-list-items.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ValueMapperFn<in TIn = any, out TOut = any> = (v: TIn) => TOut;

/**
 * Return the converter for a duck type, or false when values can be passed as is.
 *
 * @throws {Error} when the duck type is unsupported (ie: nested types, unions, unknown type ids)
 */
const getDuckTypeConverter = (
  converter: DuckValueConverter,
  duckType: DuckDBType,
  key: string
): ValueMapperFn | false => {
  const duckTypeId = duckType.typeId;
  const unsupportedError = () =>
    new Error(
      `Unsupported duck type ${duckTypeId} / ${duckType.toString()} for column '${key}'`
    );
  switch (duckTypeId) {
    case DuckDBTypeId.TIMESTAMP_MS: {
      return converter.toTimestampMs;
    }
    case DuckDBTypeId.TIMESTAMP: {
      return converter.toTimestamp;
    }
    case DuckDBTypeId.INTEGER:
    case DuckDBTypeId.UINTEGER: {
      return false;
    }
    case DuckDBTypeId.BIGINT:
    case DuckDBTypeId.UBIGINT:
    case DuckDBTypeId.HUGEINT:
    case DuckDBTypeId.UHUGEINT:
    case DuckDBTypeId.BIGNUM: {
      return converter.toBigInt;
    }
    case DuckDBTypeId.ENUM: {
      return converter.toStringEnum;
    }
    case DuckDBTypeId.UUID: {
      return converter.toUUID;
    }
    case DuckDBTypeId.VARIANT: {
      return converter.toVariant;
    }
    case DuckDBTypeId.STRUCT: {
      // Fields are converted the same way a column of their type is
      return converter.createStructConverter(
        duckType.entryNames,
        duckType.entryTypes.map((entryType, i) =>
          getDuckTypeConverter(
            converter,
            entryType,
            `${key}.${duckType.entryNames[i]}`
          )
        )
      );
    }
    // No conversion needed for these types
    case DuckDBTypeId.BIT:
    case DuckDBTypeId.BOOLEAN:
    case DuckDBTypeId.TINYINT:
    case DuckDBTypeId.USMALLINT:
    case DuckDBTypeId.UTINYINT:
    case DuckDBTypeId.VARCHAR:
    case DuckDBTypeId.SMALLINT: {
      return false;
    }
    case DuckDBTypeId.FLOAT:
    case DuckDBTypeId.DOUBLE: {
      return false;
    }
    case DuckDBTypeId.DECIMAL: {
      return converter.createDecimalConverter(duckType.width, duckType.scale);
    }
    case DuckDBTypeId.DATE: {
      return converter.toDate;
    }
    case DuckDBTypeId.LIST: {
      // Items are converted the same way a column of the list value type is
      const itemConv = getDuckTypeConverter(converter, duckType.valueType, key);
      return itemConv === false
        ? converter.toList
        : converter.createListConverter(itemConv);
    }
    // Not supported yet, listed explicitly so a new DuckDB type id is caught by
    // the switch-exhaustiveness-check lint rule
    case DuckDBTypeId.TIME:
    case DuckDBTypeId.TIME_TZ:
    case DuckDBTypeId.TIME_NS:
    case DuckDBTypeId.TIMESTAMP_S:
    case DuckDBTypeId.TIMESTAMP_NS:
    case DuckDBTypeId.TIMESTAMP_TZ:
    case DuckDBTypeId.TIMESTAMP_TZ_NS:
    case DuckDBTypeId.INTERVAL:
    case DuckDBTypeId.BLOB:
    case DuckDBTypeId.MAP:
    case DuckDBTypeId.ARRAY:
    case DuckDBTypeId.UNION:
    case DuckDBTypeId.ANY:
    case DuckDBTypeId.SQLNULL:
    case DuckDBTypeId.STRING_LITERAL:
    case DuckDBTypeId.INTEGER_LITERAL:
    case DuckDBTypeId.GEOMETRY: {
      throw unsupportedError();
    }
    // Runtime safety for type ids unknown to the installed typings
    default: {
      throw unsupportedError();
    }
  }
};

export const createDuckColumnConverters = <
  TRow extends Record<string, unknown>,
>(
  duckTypes: Record<keyof TRow, DuckDBType>
): Partial<Record<keyof TRow, ValueMapperFn>> => {
  // Null prototype: a column named like an Object.prototype member (ie:
  // `toString`) has no inherited converter
  const convMap = Object.create(null) as Partial<
    Record<keyof TRow, ValueMapperFn>
  >;
  const converter = new DuckValueConverter();

  for (const [key, duckType] of Object.entries<DuckDBType>(duckTypes)) {
    const conv = getDuckTypeConverter(converter, duckType, key);
    if (conv !== false) {
      convMap[key as keyof TRow] = conv;
    }
  }
  return convMap;
};

/**
 * For a column whose values are passed as is to the load strategy (see
 * `LoadStrategy.getRawValueColumns`), a mapper run when the row is read that
 * copies its mutable inputs: a `Date` (to its epoch, or a DATE value) and the
 * items of a list. The strategy converts the values once the chunk is full,
 * a producer reusing and changing a Date or an array between rows would
 * otherwise change the rows already read. `false` when the values are kept
 * as is (strings, numbers, bigints).
 */
const getRawValueSnapshot = (
  converter: DuckValueConverter,
  duckType: DuckDBType
): ValueMapperFn | false => {
  const { typeId } = duckType;
  if (
    typeId === DuckDBTypeId.TIMESTAMP ||
    typeId === DuckDBTypeId.TIMESTAMP_MS
  ) {
    // A number is an epoch in ms for the timestamp converters, an invalid
    // Date gives NaN, which fails the same way
    return (v: unknown) => (v instanceof Date ? v.getTime() : v);
  }
  if (typeId === DuckDBTypeId.DATE) {
    return (v: unknown) => (v instanceof Date ? converter.toDate(v) : v);
  }
  if (typeId === DuckDBTypeId.STRUCT) {
    // A copy of the declared fields (own properties only), each one with its
    // own snapshot
    const names = duckType.entryNames;
    const fieldSnapshots = duckType.entryTypes.map((entryType) =>
      getRawValueSnapshot(converter, entryType)
    );
    const numFields = names.length;
    return (v: unknown) => {
      if (v === null || typeof v !== "object" || Array.isArray(v)) {
        return v;
      }
      const record = (v instanceof DuckDBStructValue ? v.entries : v) as Record<
        string,
        unknown
      >;
      const copy = Object.create(null) as Record<string, unknown>;
      for (let i = 0; i < numFields; i++) {
        const name = names[i] ?? "";
        if (Object.hasOwn(record, name)) {
          const snapshot = fieldSnapshots[i];
          copy[name] =
            snapshot === undefined || snapshot === false
              ? record[name]
              : (snapshot(record[name]) as unknown);
        }
      }
      return copy;
    };
  }
  if (typeId === DuckDBTypeId.LIST) {
    const item = getRawValueSnapshot(converter, duckType.valueType);
    return (v: unknown) => {
      // The usual case, kept inline: it runs for each list of each row
      if (item === false && Array.isArray(v)) {
        // Faster than a spread on V8 for the short arrays of a row
        // eslint-disable-next-line unicorn/prefer-spread
        return v.slice() as unknown[];
      }
      const items = getListItems(v);
      if (items === null) {
        return v;
      }
      if (item === false) {
        return copyListItems(items);
      }
      const len = items.length;
      // eslint-disable-next-line unicorn/no-new-array
      const copy = new Array<unknown>(len);
      for (let i = 0; i < len; i++) {
        copy[i] = item(items[i]) as unknown;
      }
      return copy;
    };
  }
  return false;
};

/**
 * Snapshot mappers of the columns passed as is to the load strategy, see
 * `getRawValueSnapshot`.
 */
export const createRawValueSnapshots = <TRow extends Record<string, unknown>>(
  duckTypes: Record<keyof TRow, DuckDBType>
): Partial<Record<keyof TRow, ValueMapperFn>> => {
  const snapshots = Object.create(null) as Partial<
    Record<keyof TRow, ValueMapperFn>
  >;
  const converter = new DuckValueConverter();
  for (const [key, duckType] of Object.entries<DuckDBType>(duckTypes)) {
    const snapshot = getRawValueSnapshot(converter, duckType);
    if (snapshot !== false) {
      snapshots[key as keyof TRow] = snapshot;
    }
  }
  return snapshots;
};

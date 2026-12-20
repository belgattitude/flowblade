/* oxlint-disable unicorn/no-useless-switch-case -- the types without equivalent are listed, to keep the switch exhaustive */
import { type DuckDBType, DuckDBTypeId } from "@duckdb/node-api";
import type { QColumnType } from "@flowblade/core";

/**
 * Map a DuckDB type to a `QColumnType`, as the values are delivered by
 * `DuckdbDatasource` (JSON compatible: a BIGINT or a DECIMAL is a string,
 * a TIMESTAMP a string...). The nested types (LIST, ARRAY, STRUCT, MAP,
 * UNION) are mapped recursively. A type without equivalent (ie: VARIANT,
 * GEOMETRY) is `{ kind: "unknown" }`.
 *
 * @example
 * ```typescript
 * const result = await connection.runAndReadAll("SELECT 1::INTEGER AS id");
 * duckdbTypeToColumnType(result.columnTypes()[0]!);
 * // { kind: "number", integer: true }
 * ```
 */
export const duckdbTypeToColumnType = (type: DuckDBType): QColumnType => {
  // the JSON type is a VARCHAR alias
  if (type.alias === "JSON") {
    return { kind: "json" };
  }
  switch (type.typeId) {
    case DuckDBTypeId.BOOLEAN: {
      return { kind: "boolean" };
    }
    case DuckDBTypeId.TINYINT:
    case DuckDBTypeId.SMALLINT:
    case DuckDBTypeId.INTEGER:
    case DuckDBTypeId.UTINYINT:
    case DuckDBTypeId.USMALLINT:
    case DuckDBTypeId.UINTEGER: {
      return { kind: "number", integer: true };
    }
    case DuckDBTypeId.FLOAT:
    case DuckDBTypeId.DOUBLE: {
      // NaN and the infinities are delivered as strings
      return { kind: "number", nonFinite: "string" };
    }
    case DuckDBTypeId.BIGINT:
    case DuckDBTypeId.UBIGINT:
    case DuckDBTypeId.HUGEINT:
    case DuckDBTypeId.UHUGEINT:
    case DuckDBTypeId.BIGNUM: {
      return { kind: "bigint" };
    }
    case DuckDBTypeId.DECIMAL: {
      return { kind: "decimal", precision: type.width, scale: type.scale };
    }
    case DuckDBTypeId.VARCHAR:
    case DuckDBTypeId.BIT: {
      return { kind: "string" };
    }
    case DuckDBTypeId.BLOB: {
      return { kind: "binary" };
    }
    case DuckDBTypeId.DATE: {
      return { kind: "date", as: "string", format: "duckdb" };
    }
    case DuckDBTypeId.TIME:
    case DuckDBTypeId.TIME_NS: {
      return { kind: "time", as: "string", format: "duckdb" };
    }
    case DuckDBTypeId.TIME_TZ: {
      return { kind: "time", timezone: true, as: "string", format: "duckdb" };
    }
    case DuckDBTypeId.TIMESTAMP:
    case DuckDBTypeId.TIMESTAMP_S:
    case DuckDBTypeId.TIMESTAMP_MS:
    case DuckDBTypeId.TIMESTAMP_NS: {
      return { kind: "datetime", as: "string", format: "duckdb" };
    }
    case DuckDBTypeId.TIMESTAMP_TZ:
    case DuckDBTypeId.TIMESTAMP_TZ_NS: {
      return {
        kind: "datetime",
        timezone: true,
        as: "string",
        format: "duckdb",
      };
    }
    case DuckDBTypeId.INTERVAL: {
      return { kind: "interval" };
    }
    case DuckDBTypeId.UUID: {
      return { kind: "uuid" };
    }
    case DuckDBTypeId.ENUM: {
      return { kind: "enum", values: [...type.values] };
    }
    case DuckDBTypeId.LIST: {
      return { kind: "array", item: duckdbTypeToColumnType(type.valueType) };
    }
    case DuckDBTypeId.ARRAY: {
      return {
        kind: "array",
        item: duckdbTypeToColumnType(type.valueType),
        length: type.length,
      };
    }
    case DuckDBTypeId.STRUCT: {
      if (type.isTuple) {
        // unnamed members, delivered as an array: no equivalent yet
        return { kind: "unknown" };
      }
      return {
        kind: "object",
        fields: Object.fromEntries(
          type.entryTypes.map((entryType, index) => [
            type.entryNames[index] ?? String(index),
            duckdbTypeToColumnType(entryType),
          ])
        ),
      };
    }
    case DuckDBTypeId.MAP: {
      return {
        kind: "map",
        key: duckdbTypeToColumnType(type.keyType),
        value: duckdbTypeToColumnType(type.valueType),
      };
    }
    case DuckDBTypeId.UNION: {
      return {
        kind: "union",
        variants: Object.fromEntries(
          type.memberTypes.map((memberType, index) => [
            type.memberTags[index] ?? String(index),
            duckdbTypeToColumnType(memberType),
          ])
        ),
      };
    }
    // no equivalent
    case DuckDBTypeId.ANY:
    case DuckDBTypeId.SQLNULL:
    case DuckDBTypeId.STRING_LITERAL:
    case DuckDBTypeId.INTEGER_LITERAL:
    case DuckDBTypeId.GEOMETRY:
    case DuckDBTypeId.VARIANT:
    default: {
      return { kind: "unknown" };
    }
  }
};

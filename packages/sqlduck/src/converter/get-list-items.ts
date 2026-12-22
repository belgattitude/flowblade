import { DuckDBListValue } from "@duckdb/node-api";

/**
 * Items of a list value: an array, a typed array (ie: `Float32Array`) or a
 * `DuckDBListValue`. Null when the value isn't a list.
 */
export const getListItems = (v: unknown): readonly unknown[] | null => {
  if (Array.isArray(v)) {
    return v as readonly unknown[];
  }
  if (v instanceof DuckDBListValue) {
    return v.items;
  }
  return ArrayBuffer.isView(v) && !(v instanceof DataView)
    ? (v as unknown as readonly unknown[])
    : null;
};

/**
 * Independent copy of the items of a list. The `slice` of a `Buffer` shares
 * its memory, so typed arrays are copied to an array.
 */
export const copyListItems = <T>(items: readonly T[]): readonly T[] =>
  ArrayBuffer.isView(items)
    ? [...items]
    : // Faster than a spread on V8 for the short arrays of a row
      // eslint-disable-next-line unicorn/prefer-spread
      items.slice();

/**
 * Text of a value of a cache key: two different values never have the same one,
 * and equal ones always do, whatever the runtime (`serialize()` of `node:v8`
 * has another format in Bun, and two for a number, depending on its storage).
 *
 * The value must be supported: see `assertCacheKeyParameters()`.
 */
export const encodeKeyValue = (value: unknown): string => {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "bigint") {
    return `${value}n`;
  }
  if (typeof value !== "object" || value === null) {
    return Object.is(value, -0) ? "-0" : String(value);
  }
  if (value instanceof Date) {
    return `date:${value.getTime()}`;
  }
  if (Buffer.isBuffer(value)) {
    return `buffer:${value.toString("hex")}`;
  }
  if (Array.isArray(value)) {
    // `Array.from()` also reads the holes, as undefined
    return `[${Array.from(value, (item) => encodeKeyValue(item)).join(",")}]`;
  }
  return `{${Object.entries(value)
    .map(([key, item]) => `${JSON.stringify(key)}:${encodeKeyValue(item)}`)
    .join(",")}}`;
};

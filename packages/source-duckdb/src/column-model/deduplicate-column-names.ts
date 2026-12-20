/**
 * Deduplicate column names like DuckDB does for the row objects of a result
 * (`DuckDBResult.deduplicatedColumnNames()`): the second "a" is "a:1", the
 * third "a:2"... A prepared statement only reports the raw names.
 *
 * @example
 * ```typescript
 * deduplicateColumnNames(["a", "b", "a"]); // ["a", "b", "a:1"]
 * ```
 *
 * @internal
 */
export const deduplicateColumnNames = (names: readonly string[]): string[] => {
  const counts = new Map<string, number>();
  return names.map((name) => {
    const count = (counts.get(name) ?? 0) + 1;
    counts.set(name, count);
    return count > 1 ? `${name}:${count - 1}` : name;
  });
};

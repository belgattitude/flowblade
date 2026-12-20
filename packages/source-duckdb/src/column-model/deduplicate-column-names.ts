/**
 * Deduplicate column names like DuckDB does for the row objects of a result
 * (`DuckDBResult.deduplicatedColumnNames()`): the second "a" is "a:1", the
 * third "a:2"... A prepared statement only reports the raw names.
 *
 * A generated name never collides with another column: when "a:1" is already
 * a column (or was generated), the next free suffix is used. The row objects
 * of DuckDB don't do it (the later column overwrites the earlier one).
 *
 * @example
 * ```typescript
 * deduplicateColumnNames(["a", "b", "a"]); // ["a", "b", "a:1"]
 * deduplicateColumnNames(["a", "a:1", "a"]); // ["a", "a:1", "a:2"]
 * ```
 *
 * @internal
 */
export const deduplicateColumnNames = (names: readonly string[]): string[] => {
  const used = new Set(names);
  const counts = new Map<string, number>();
  return names.map((name) => {
    const previous = counts.get(name);
    if (previous === undefined) {
      counts.set(name, 0);
      return name;
    }
    let count = previous + 1;
    let candidate = `${name}:${count}`;
    while (used.has(candidate)) {
      count++;
      candidate = `${name}:${count}`;
    }
    counts.set(name, count);
    used.add(candidate);
    return candidate;
  });
};

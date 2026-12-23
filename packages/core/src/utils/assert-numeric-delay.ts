/**
 * Check an option holding a number of milliseconds: a `number`, not a string
 * such as `"30"` (ie: read from the environment), which would be concatenated
 * rather than added.
 *
 * @param range - "positive" also accepts `Infinity` (ie: no timeout)
 *
 * @throws {RangeError} when it isn't a number of the range
 *
 * @example
 * ```typescript
 * assertNumericDelay("idleTimeoutMs", idleTimeoutMs, "positive");
 * assertNumericDelay("baseDelayMs", baseDelayMs, "non-negative finite");
 * ```
 */
export const assertNumericDelay = (
  name: string,
  value: unknown,
  range: "positive" | "non-negative finite"
): void => {
  const isValid =
    typeof value === "number" &&
    (range === "positive" ? value > 0 : Number.isFinite(value) && value >= 0);
  if (!isValid) {
    const expected =
      range === "positive"
        ? "a positive number or Infinity"
        : "a non-negative finite number";
    const received = typeof value === "string" ? `'${value}'` : String(value);
    throw new RangeError(`${name} must be ${expected}, got ${received}`);
  }
};

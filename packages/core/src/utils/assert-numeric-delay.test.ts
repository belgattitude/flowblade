import { describe, expect, it } from "vitest";

import { assertNumericDelay } from "./assert-numeric-delay";

const isAccepted = (
  value: unknown,
  range: Parameters<typeof assertNumericDelay>[2]
): boolean => {
  try {
    assertNumericDelay("delayMs", value, range);
    return true;
  } catch {
    return false;
  }
};

describe(assertNumericDelay, () => {
  const values = [0, 0.5, 30, Infinity, -1, Number.NaN, "30", null, undefined];

  it("should accept the numbers of the range only", () => {
    expect(
      values.filter((value) => isAccepted(value, "positive"))
    ).toStrictEqual([0.5, 30, Infinity]);
    expect(
      values.filter((value) => isAccepted(value, "non-negative finite"))
    ).toStrictEqual([0, 0.5, 30]);
  });

  it("should tell what was received", () => {
    expect(() => {
      assertNumericDelay("idleTimeoutMs", 0, "positive");
    }).toThrow(
      new RangeError(
        "idleTimeoutMs must be a positive number or Infinity, got 0"
      )
    );
    expect(() => {
      assertNumericDelay("baseDelayMs", "30", "non-negative finite");
    }).toThrow(
      new RangeError(
        "baseDelayMs must be a non-negative finite number, got '30'"
      )
    );
  });
});

import { describe, expect, it } from "vitest";

import { formatDuration } from "./format-duration";

describe("formatDuration", () => {
  it.each([
    [0, "0ms"],
    [500, "500ms"],
    [1000, "1s"],
    [600_000, "10m"],
    [5_400_000, "1h 30m"],
    [93_784_000, "1d 2h"],
    [-5, "0ms"],
  ])("formats %d ms as %s", (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected);
  });
});

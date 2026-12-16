import { describe, expect, it } from "vitest";

import { formatAgo } from "./format-ago.ts";

describe("formatAgo", () => {
  it("uses the largest whole unit", () => {
    expect(formatAgo(0)).toBe("0 seconds ago");
    expect(formatAgo(42.7)).toBe("42 seconds ago");
    expect(formatAgo(60)).toBe("1 minute ago");
    expect(formatAgo(2 * 3600 - 1)).toBe("1 hour ago");
    expect(formatAgo(3 * 86_400 + 5)).toBe("3 days ago");
  });

  it("follows the locale", () => {
    expect(formatAgo(3600, "fr")).toBe("il y a 1 heure");
  });

  it("formats in the narrow style", () => {
    expect(formatAgo(2, "en", "narrow")).toBe("2s ago");
    expect(formatAgo(5 * 60, "en", "narrow")).toBe("5m ago");
    expect(formatAgo(3600, "en", "narrow")).toBe("1h ago");
    expect(formatAgo(3 * 86_400, "en", "narrow")).toBe("3d ago");
  });
});

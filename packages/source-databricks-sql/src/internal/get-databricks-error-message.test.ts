import { describe, expect, it } from "vitest";

import { getDatabricksErrorMessage } from "./get-databricks-error-message.ts";

describe("getDatabricksErrorMessage", () => {
  it("should read the message of a StatusError-like object", () => {
    expect(
      getDatabricksErrorMessage({
        name: "Status Error",
        message: "[TABLE_OR_VIEW_NOT_FOUND] nope",
        code: 1,
      })
    ).toBe("[TABLE_OR_VIEW_NOT_FOUND] nope");
  });

  it("should keep the core behavior for the other values", () => {
    expect(getDatabricksErrorMessage(new Error("boom"))).toBe("boom");
    expect(getDatabricksErrorMessage("text")).toBe("text");
    expect(getDatabricksErrorMessage({ message: "" })).toBe("Unknown error");
    expect(getDatabricksErrorMessage({ message: 1 })).toBe("Unknown error");
    expect(getDatabricksErrorMessage(null)).toBe("Unknown error");
  });
});

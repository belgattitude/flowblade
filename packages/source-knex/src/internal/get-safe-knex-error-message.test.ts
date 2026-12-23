import { describe, expect, it } from "vitest";

import { getSafeKnexErrorMessage } from "./get-safe-knex-error-message.ts";

describe(getSafeKnexErrorMessage, () => {
  it("should hide the message of a driver error and keep its code", () => {
    const error = Object.assign(
      new Error("select * from u where email = 'a@b.c' - boom"),
      { code: "23505" }
    );

    expect(getSafeKnexErrorMessage(error)).toBe("Query failed (code 23505)");
  });

  it("should hide an error without code looking like a driver error", () => {
    const error = Object.assign(new Error("secret"), { sqlMessage: "secret" });

    expect(getSafeKnexErrorMessage(error)).toBe("Query failed");
  });

  it.each([[[new Error("secret")]], [[]], [[null]]])(
    "should hide the messages of an array of errors (%j)",
    (errors) => {
      expect(getSafeKnexErrorMessage(errors)).toBe("Query failed");
    }
  );

  it("should keep the message of other errors (abort reason, usage)", () => {
    expect(getSafeKnexErrorMessage(new Error("stop"))).toBe("stop");
    expect(
      getSafeKnexErrorMessage(new DOMException("aborted", "AbortError"))
    ).toBe("aborted");
  });
});

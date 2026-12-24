import { describe, expect, it } from "vitest";

import { assertBunVersion } from "./assert-bun-version.ts";

describe(assertBunVersion, () => {
  it.for(["1.5.0", "1.10.0", "2.0.0", "1.5.1-canary.20261223T141006"])(
    "should accept Bun %s",
    (version) => {
      expect(() => {
        assertBunVersion({ Bun: { version } });
      }).not.toThrow();
    }
  );

  it.for(["1.4.5", "0.9.0", "unknown"])("should refuse Bun %s", (version) => {
    expect(() => {
      assertBunVersion({ Bun: { version } });
    }).toThrow(
      `@flowblade/source-bun-sql needs Bun 1.5 or newer, it runs on Bun ${version}`
    );
  });

  it("should accept the current runtime, and refuse another one", () => {
    expect(() => {
      assertBunVersion();
    }).not.toThrow();
    expect(() => {
      assertBunVersion({});
    }).toThrow("it runs on another runtime");
  });
});

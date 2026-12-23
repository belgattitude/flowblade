import { describe, expect, it } from "vitest";

import { createSizeLimitConfig } from "./create-size-limit-config.ts";

const check = { name: "all", path: ["dist/index.js"], import: "*" };

describe(createSizeLimitConfig, () => {
  it("should only check the uncompressed size of a Node.js package", () => {
    expect(
      createSizeLimitConfig({
        platform: "node",
        checks: [{ ...check, limit: "50 kB" }],
      })
    ).toStrictEqual([{ ...check, limit: "50 kB", brotli: false }]);
  });

  it("should check both sizes of a neutral package, bundled for its browsers", () => {
    const config = createSizeLimitConfig({
      platform: "neutral",
      checks: [
        { ...check, limit: { compressed: "7 kB", uncompressed: "25 kB" } },
      ],
    });

    expect(config).toStrictEqual([
      {
        ...check,
        name: "all, compressed",
        limit: "7 kB",
        modifyRolldownConfig: expect.any(Function),
      },
      {
        ...check,
        name: "all, uncompressed",
        limit: "25 kB",
        brotli: false,
        modifyRolldownConfig: expect.any(Function),
      },
    ]);
  });
});

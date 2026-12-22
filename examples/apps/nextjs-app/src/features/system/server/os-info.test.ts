import { describe, expect, it } from "vitest";

import { parseOsRelease } from "./os-info.ts";

describe("parseOsRelease", () => {
  it("reads quoted and bare values, skipping comments and blank lines", () => {
    const debian = `PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"
NAME="Debian GNU/Linux"
VERSION_ID="12"
VERSION_CODENAME=bookworm
# a comment

ID=debian`;

    expect(parseOsRelease(debian)).toStrictEqual({
      PRETTY_NAME: "Debian GNU/Linux 12 (bookworm)",
      NAME: "Debian GNU/Linux",
      VERSION_ID: "12",
      VERSION_CODENAME: "bookworm",
      ID: "debian",
    });
  });

  it("has no codename for Alpine", () => {
    const alpine = `NAME="Alpine Linux"
ID=alpine
VERSION_ID=3.20.3`;

    expect(parseOsRelease(alpine).VERSION_CODENAME).toBeUndefined();
  });
});

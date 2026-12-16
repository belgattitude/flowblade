import { describe, expect, it } from "vitest";

import { getLinuxFsType } from "./storage-info.ts";

describe("getLinuxFsType", () => {
  it("tells network filesystems from local ones", () => {
    expect(getLinuxFsType(0x69_69)).toStrictEqual({
      name: "nfs",
      kind: "network",
    });
    expect(getLinuxFsType(0xef_53)).toStrictEqual({
      name: "ext4",
      kind: "local",
    });
  });

  it("reads magic numbers given as negative int32", () => {
    // 0xFF534D42 (cifs) overflows an int32
    expect(getLinuxFsType(0xff_53_4d_42 - 2 ** 32)?.name).toBe("cifs");
  });

  it("returns null for an unknown filesystem", () => {
    expect(getLinuxFsType(42)).toBeNull();
  });
});

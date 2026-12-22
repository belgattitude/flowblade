import { describe, expect, it } from "vitest";

import {
  getCpuInfo,
  parseCgroupV1CpuQuota,
  parseCgroupV2CpuMax,
} from "./cpu-info.ts";

describe("parseCgroupV2CpuMax", () => {
  it("divides the quota by the period", () => {
    expect(parseCgroupV2CpuMax("200000 100000\n")).toBe(2);
    expect(parseCgroupV2CpuMax("50000 100000")).toBe(0.5);
  });

  it("returns null when unlimited or not understood", () => {
    expect(parseCgroupV2CpuMax("max 100000\n")).toBeNull();
    expect(parseCgroupV2CpuMax("")).toBeNull();
    expect(parseCgroupV2CpuMax("abc def")).toBeNull();
  });
});

describe("parseCgroupV1CpuQuota", () => {
  it("divides the quota by the period, -1 being unlimited", () => {
    expect(parseCgroupV1CpuQuota("150000\n", "100000\n")).toBe(1.5);
    expect(parseCgroupV1CpuQuota("-1\n", "100000\n")).toBeNull();
  });
});

describe("getCpuInfo", () => {
  it("reads the running machine without throwing", () => {
    const info = getCpuInfo();

    expect(info.hostCpus).toBeGreaterThan(0);
    expect(info.availableParallelism).toBeGreaterThan(0);
  });
});

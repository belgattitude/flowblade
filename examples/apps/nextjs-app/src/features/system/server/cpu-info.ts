import "server-only";
import fs from "node:fs";
import os from "node:os";

export interface CpuInfo {
  /** e.g. "AMD EPYC 7763 64-Core Processor", null when not reported (some ARM hosts) */
  model: string | null;
  /** Logical CPUs of the machine: the host or VM in a container */
  hostCpus: number;
  /** What Node / Bun reckons it can use: follows the CPU affinity, not always the quota */
  availableParallelism: number;
  /**
   * CPUs the container may use, from its cgroup quota: 0.5, 2...
   * Null when unlimited or unknown (not Linux, not readable)
   */
  cgroupCpuLimit: number | null;
}

/**
 * cgroup v2 cpu.max: "max 100000" (no limit) or "200000 100000" (2 CPUs).
 * Null when unlimited or not understood.
 */
export const parseCgroupV2CpuMax = (content: string): number | null => {
  const [quota, period] = content.trim().split(/\s+/);
  if (quota === undefined || period === undefined || quota === "max") {
    return null;
  }
  return toCpuLimit(Number(quota), Number(period));
};

/** cgroup v1: cpu.cfs_quota_us is -1 when unlimited */
export const parseCgroupV1CpuQuota = (
  quotaContent: string,
  periodContent: string
): number | null =>
  toCpuLimit(Number(quotaContent.trim()), Number(periodContent.trim()));

const toCpuLimit = (quota: number, period: number): number | null =>
  Number.isFinite(quota) && Number.isFinite(period) && quota > 0 && period > 0
    ? quota / period
    : null;

const readFile = (file: string): string | null => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

const getCgroupCpuLimit = (): number | null => {
  if (os.platform() !== "linux") {
    return null;
  }
  try {
    const cpuMax = readFile("/sys/fs/cgroup/cpu.max");
    if (cpuMax !== null) {
      return parseCgroupV2CpuMax(cpuMax);
    }
    const quota = readFile("/sys/fs/cgroup/cpu/cpu.cfs_quota_us");
    const period = readFile("/sys/fs/cgroup/cpu/cpu.cfs_period_us");
    return quota === null || period === null
      ? null
      : parseCgroupV1CpuQuota(quota, period);
  } catch {
    return null;
  }
};

const getModel = (cpus: os.CpuInfo[]): string | null => {
  const model = cpus[0]?.model.trim() ?? "";
  return model === "" ? null : model;
};

/** Never throws: what can't be read is left out */
export const getCpuInfo = (): CpuInfo => {
  let cpus: os.CpuInfo[] = [];
  try {
    cpus = os.cpus();
  } catch {
    // Left empty
  }
  let availableParallelism = cpus.length;
  try {
    availableParallelism = os.availableParallelism();
  } catch {
    // Falls back to the host CPUs
  }
  return {
    model: getModel(cpus),
    hostCpus: cpus.length,
    availableParallelism,
    cgroupCpuLimit: getCgroupCpuLimit(),
  };
};

import "server-only";
import fs from "node:fs";
import os from "node:os";

export interface OsDistribution {
  /** e.g. "Debian GNU/Linux", "Alpine Linux", "macOS" */
  name: string;
  /** e.g. "12", "3.20.3", null when unknown */
  version: string | null;
  /** e.g. "bookworm", null when the distribution has none (Alpine) */
  codename: string | null;
}

export interface OsInfo {
  distribution: OsDistribution;
  /** Linux kernel or Darwin release, e.g. "6.8.0-1021-azure" */
  kernel: string;
  /** e.g. "x64", "arm64" */
  arch: string;
  /** Seconds since the machine booted: the host or VM one in a container */
  systemUptime: number;
  /** Seconds since this process started */
  processUptime: number;
}

/** KEY=value or KEY="value" lines of os-release(5) */
export const parseOsRelease = (content: string): Record<string, string> =>
  Object.fromEntries(
    content
      .split("\n")
      .map((line) => /^([A-Z0-9_]+)=(.*)$/.exec(line.trim()))
      .filter((match) => match !== null)
      .map(([, key = "", value = ""]) => [
        key,
        value.replace(/^(["'])(.*)\1$/, "$2"),
      ])
  );

const nonEmpty = (value: string | undefined): string | null =>
  value === undefined || value.trim() === "" ? null : value.trim();

const getDistribution = (): OsDistribution => {
  if (os.platform() !== "linux") {
    return {
      name: os.platform() === "darwin" ? "macOS" : os.type(),
      version: null,
      codename: null,
    };
  }
  for (const file of ["/etc/os-release", "/usr/lib/os-release"]) {
    try {
      const release = parseOsRelease(
        fs.readFileSync(/*turbopackIgnore: true*/ file, "utf8")
      );
      return {
        name: nonEmpty(release.NAME) ?? "Linux",
        version: nonEmpty(release.VERSION_ID),
        codename: nonEmpty(release.VERSION_CODENAME),
      };
    } catch {
      // Try the next one
    }
  }
  return { name: "Linux", version: null, codename: null };
};

const tryOr = <T>(read: () => T, fallback: T): T => {
  try {
    return read();
  } catch {
    return fallback;
  }
};

/** Never throws: what can't be read is left as unknown */
export const getOsInfo = (): OsInfo => {
  return {
    distribution: tryOr(getDistribution, {
      name: os.type(),
      version: null,
      codename: null,
    }),
    kernel: tryOr(() => os.release(), "unknown"),
    arch: os.arch(),
    systemUptime: tryOr(() => os.uptime(), 0),
    processUptime: process.uptime(),
  };
};

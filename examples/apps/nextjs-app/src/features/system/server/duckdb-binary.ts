import "server-only";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export interface BinarySlice {
  /** "x86_64", "arm64" */
  arch: string;
  sizeBytes: number;
}

export interface DuckdbBinary {
  /** The DuckDB library, e.g. ".../libduckdb.so" */
  path: string;
  sizeBytes: number;
  /**
   * macOS universal binary: one slice per architecture, only the running one
   * is loaded. Null for a single architecture file (Linux, Windows)
   */
  slices: BinarySlice[] | null;
  /** Architecture of this process, as in the slices: "arm64", "x86_64" */
  runningArch: string;
}

const MACHO_CPU_TYPES: ReadonlyMap<number, string> = new Map([
  [0x01_00_00_07, "x86_64"],
  [0x01_00_00_0c, "arm64"],
]);

/**
 * Mach-O fat header, big-endian: magic, number of slices, then per slice
 * cputype, cpusubtype, offset, size, align (32-bit fields, or 64-bit
 * offset / size with the 0xCAFEBABF magic). Null when not a fat binary.
 */
export const parseFatHeader = (header: Buffer): BinarySlice[] | null => {
  if (header.length < 8) {
    return null;
  }
  const magic = header.readUInt32BE(0);
  const is64 = magic === 0xca_fe_ba_bf;
  if (magic !== 0xca_fe_ba_be && !is64) {
    return null;
  }
  const count = header.readUInt32BE(4);
  const entrySize = is64 ? 32 : 20;
  // Java class files share the magic: they'd claim dozens of "slices"
  if (count === 0 || count > 8 || header.length < 8 + count * entrySize) {
    return null;
  }
  return Array.from({ length: count }, (_, i) => {
    const entry = 8 + i * entrySize;
    const cpuType = header.readInt32BE(entry);
    return {
      arch: MACHO_CPU_TYPES.get(cpuType) ?? `cpu ${cpuType.toString(16)}`,
      sizeBytes: is64
        ? Number(header.readBigUInt64BE(entry + 16))
        : header.readUInt32BE(entry + 12),
    };
  });
};

const readSlices = (file: string): BinarySlice[] | null => {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, "r");
    const header = Buffer.alloc(8 + 8 * 32);
    const read = fs.readSync(fd, header, 0, header.length, 0);
    return parseFatHeader(header.subarray(0, read));
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Nothing to do
      }
    }
  }
};

const LIBRARY_NAMES = ["libduckdb.so", "libduckdb.dylib", "duckdb.dll"];

/** The libduckdb mapped in the process: /proc/<pid>/maps lines end with the file */
export const findLibraryInMaps = (maps: string): string | null => {
  for (const line of maps.split("\n")) {
    const file = line.slice(line.indexOf("/"));
    if (
      line.includes("/") &&
      LIBRARY_NAMES.includes(path.basename(file.trim()))
    ) {
      return file.trim();
    }
  }
  return null;
};

/** Linux only, whatever the bundling: the file really loaded */
const findLoadedLibrary = (): string | null => {
  try {
    return findLibraryInMaps(fs.readFileSync("/proc/self/maps", "utf8"));
  } catch {
    return null;
  }
};

/** @duckdb/node-api -> @duckdb/node-bindings -> @duckdb/node-bindings-<platform>-<arch> */
const findInstalledLibrary = (): string | null => {
  try {
    // From the app root: import.meta.url points into the bundle once built
    const fromApp = createRequire(
      path.join(/*turbopackIgnore: true*/ process.cwd(), "package.json")
    );
    const fromApi = createRequire(fromApp.resolve("@duckdb/node-api"));
    const fromBindings = createRequire(
      fromApi.resolve("@duckdb/node-bindings")
    );
    const dir = path.dirname(
      fromBindings.resolve(
        `@duckdb/node-bindings-${process.platform}-${process.arch}/package.json`
      )
    );
    return (
      LIBRARY_NAMES.map((name) =>
        path.join(/*turbopackIgnore: true*/ dir, name)
      ).find((file) => fs.existsSync(file)) ?? null
    );
  } catch {
    return null;
  }
};

/** Never throws: null when the library can't be found */
export const getDuckdbBinary = (): DuckdbBinary | null => {
  const file = findLoadedLibrary() ?? findInstalledLibrary();
  if (file === null) {
    return null;
  }
  try {
    return {
      path: file,
      sizeBytes: fs.statSync(/*turbopackIgnore: true*/ file).size,
      slices: readSlices(file),
      runningArch: process.arch === "x64" ? "x86_64" : process.arch,
    };
  } catch {
    return null;
  }
};

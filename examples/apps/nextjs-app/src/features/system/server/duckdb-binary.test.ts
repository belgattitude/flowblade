import { describe, expect, it } from "vitest";

import {
  findLibraryInMaps,
  getDuckdbBinary,
  parseFatHeader,
} from "./duckdb-binary.ts";

describe("findLibraryInMaps", () => {
  it("finds the mapped libduckdb, paths with spaces included", () => {
    const maps = `55d0c0a00000-55d0c0a21000 r--p 00000000 00:2f 1234  /usr/local/bin/bun
7f1c2a000000-7f1c2c000000 r-xp 00000000 00:2f 5678  /app/node_modules/@duckdb/node-bindings-linux-x64/libduckdb.so
7f1c2e000000-7f1c2e001000 rw-p 00000000 00:00 0
7f1c30000000-7f1c30010000 r-xp 00000000 00:2f 9012  /my app/libduckdb.so`;

    expect(findLibraryInMaps(maps)).toBe(
      "/app/node_modules/@duckdb/node-bindings-linux-x64/libduckdb.so"
    );
  });

  it("returns null when DuckDB is not loaded", () => {
    expect(
      findLibraryInMaps("7f1c2e000000-7f1c2e001000 rw-p 0 00:00 0")
    ).toBeNull();
  });
});

describe("getDuckdbBinary", () => {
  it("finds the installed library of this platform", () => {
    expect(getDuckdbBinary()?.sizeBytes).toBeGreaterThan(1_000_000);
  });
});

describe("parseFatHeader", () => {
  const fatHeader = (slices: [number, number][]) => {
    const header = Buffer.alloc(8 + slices.length * 20);
    header.writeUInt32BE(0xca_fe_ba_be, 0);
    header.writeUInt32BE(slices.length, 4);
    for (const [i, [cpuType, size]] of slices.entries()) {
      header.writeInt32BE(cpuType, 8 + i * 20);
      header.writeUInt32BE(size, 8 + i * 20 + 12);
    }
    return header;
  };

  it("lists the slices of a universal binary", () => {
    expect(
      parseFatHeader(
        fatHeader([
          [0x01_00_00_07, 59_000_000],
          [0x01_00_00_0c, 58_000_000],
        ])
      )
    ).toStrictEqual([
      { arch: "x86_64", sizeBytes: 59_000_000 },
      { arch: "arm64", sizeBytes: 58_000_000 },
    ]);
  });

  it("returns null for a single architecture file", () => {
    // ELF magic
    expect(
      parseFatHeader(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]))
    ).toBeNull();
  });
});

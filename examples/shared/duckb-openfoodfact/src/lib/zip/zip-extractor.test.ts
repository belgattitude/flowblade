// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

import { ZipExtractor } from "#zip-extractor";

import { AbstractZipExtractor } from "./abstract-zip-extractor.ts";
import { BunZipExtractor } from "./bun-zip-extractor.ts";
import { NodeZipExtractor } from "./node-zip-extractor.ts";

const csv = "gtin,name\n0700890909024,test\n".repeat(100);

/** A zip with these entries, built with node:zlib (Node.js >= 26.8, Bun) */
const createZip = (file: string, entries: Record<string, string>): void => {
  const zipEntries = Object.entries(entries).map(([name, content]) =>
    zlib.ZipEntry.createSync(name, Buffer.from(content))
  );
  fs.writeFileSync(
    file,
    Buffer.concat([...zlib.createZipArchiveSync(zipEntries)])
  );
};

const canCreateZip =
  typeof (zlib as Partial<typeof zlib>).ZipEntry === "function";

/**
 * The extractors of this runtime: Node.js runs the node one, Bun both. An
 * entry outside of the directory (`../file`) is rejected by the node one,
 * and written inside of the directory by Bun.
 */
const extractors = [
  {
    name: "NodeZipExtractor",
    isSupported: NodeZipExtractor.isSupported(),
    create: () => new NodeZipExtractor(),
    zipSlip: "reject",
  },
  {
    name: "BunZipExtractor",
    isSupported: BunZipExtractor.isSupported(),
    create: () => new BunZipExtractor(),
    zipSlip: "inside",
  },
] as const;

describe("AbstractZipExtractor.resolveInside", () => {
  it("resolves an entry inside of the directory", () => {
    expect(AbstractZipExtractor.resolveInside("/out", "data/a.csv")).toBe(
      path.resolve("/out/data/a.csv")
    );
  });

  it("rejects an entry outside of the directory (zip slip)", () => {
    expect(() =>
      AbstractZipExtractor.resolveInside("/out", "../a.csv")
    ).toThrow("Zip entry outside of the output directory: ../a.csv");
    expect(() => AbstractZipExtractor.resolveInside("/out", "/etc/a")).toThrow(
      /outside of the output directory/
    );
  });
});

describe("#zip-extractor", () => {
  // vite resolves package.json#imports with its own conditions (no `bun`):
  // under vitest it's always the `default` one. `bun <script>` gets the Bun
  // extractor, `node <script>` the Node.js one.
  it("is an extractor supported by the runtime", () => {
    expect([NodeZipExtractor, BunZipExtractor]).toContain(ZipExtractor);
    expect(ZipExtractor.isSupported()).toBe(canCreateZip);
  });
});

describe.each(extractors.filter((e) => e.isSupported && canCreateZip))(
  "$name",
  ({ create, zipSlip }) => {
    let dir: string;
    let outDir: string;
    let zipFile: string;
    const extractor = create();

    /** the files and directories left in outDir */
    const outDirContent = () =>
      fs.existsSync(outDir)
        ? fs
            .readdirSync(outDir, { recursive: true, encoding: "utf8" })
            .toSorted((a, b) => a.localeCompare(b))
        : [];

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "zip-extractor-"));
      outDir = path.join(dir, "out");
      zipFile = path.join(dir, "archive.zip");
    });

    afterEach(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it("extracts the files", async () => {
      createZip(zipFile, { "a.csv": csv, "docs/readme.txt": "hello" });

      const files = await extractor.extract(zipFile, outDir);

      expect(files).toStrictEqual([
        { name: "a.csv", path: path.join(outDir, "a.csv"), size: csv.length },
        {
          name: "docs/readme.txt",
          path: path.join(outDir, "docs", "readme.txt"),
          size: 5,
        },
      ]);
      expect(fs.readFileSync(path.join(outDir, "a.csv"), "utf8")).toBe(csv);
      expect(outDirContent()).toStrictEqual([
        "a.csv",
        "docs",
        path.join("docs", "readme.txt"),
      ]);
    });

    it("only extracts the entries matching the glob", async () => {
      createZip(zipFile, { "a.csv": csv, "b.txt": "b" });

      const files = await extractor.extract(zipFile, outDir, { glob: "*.csv" });

      expect(files.map((f) => f.name)).toStrictEqual(["a.csv"]);
      expect(outDirContent()).toStrictEqual(["a.csv"]);
    });

    it("refuses to overwrite a file with overwrite: false", async () => {
      createZip(zipFile, { "a.csv": csv });
      fs.mkdirSync(outDir);
      fs.writeFileSync(path.join(outDir, "a.csv"), "previous");

      await expect(
        extractor.extract(zipFile, outDir, { overwrite: false })
      ).rejects.toThrow(/^The file already exists/);
      expect(fs.readFileSync(path.join(outDir, "a.csv"), "utf8")).toBe(
        "previous"
      );
      expect(outDirContent()).toStrictEqual(["a.csv"]);
    });

    it(
      "rejects an entry outside of the output directory",
      { skip: zipSlip !== "reject" },
      async () => {
        createZip(zipFile, { "../evil.txt": "evil" });

        await expect(extractor.extract(zipFile, outDir)).rejects.toThrow(
          /outside of the output directory/
        );
        expect(fs.existsSync(path.join(dir, "evil.txt"))).toBe(false);
        expect(outDirContent()).toStrictEqual([]);
      }
    );

    it(
      "writes an entry outside of the output directory inside of it",
      { skip: zipSlip !== "inside" },
      async () => {
        createZip(zipFile, { "../evil.txt": "evil" });

        await expect(extractor.extract(zipFile, outDir)).resolves.toMatchObject(
          [{ name: "evil.txt" }]
        );
        expect(fs.existsSync(path.join(dir, "evil.txt"))).toBe(false);
      }
    );

    it("leaves no partial file for a corrupted entry", async () => {
      // stored without compression: too short to be compressed
      createZip(zipFile, { "a.txt": "CONTENT" });
      const bytes = fs.readFileSync(zipFile);
      bytes[bytes.indexOf("CONTENT")] = "X".codePointAt(0) ?? 0;
      fs.writeFileSync(zipFile, bytes);

      await expect(extractor.extract(zipFile, outDir)).rejects.toThrow(/crc/i);
      expect(outDirContent()).toStrictEqual([]);
    });

    it("rejects a missing zip file", async () => {
      await expect(extractor.extract(zipFile, outDir)).rejects.toThrow(
        /^The zip file doesn't exist/
      );
    });
  }
);

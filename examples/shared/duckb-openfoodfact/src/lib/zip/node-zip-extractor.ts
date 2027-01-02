import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";

import { AbstractZipExtractor } from "./abstract-zip-extractor.ts";

/**
 * Zip extraction with the `ZipFile` of `node:zlib` (Node.js >= 26.8,
 * experimental): the central directory is read, then each entry is streamed
 * to disk and its CRC-32 checked.
 */
export class NodeZipExtractor extends AbstractZipExtractor {
  readonly runtime = "node";
  readonly #ZipFile: typeof zlib.ZipFile;

  /** @throws {Error} on Node.js < 26.8 */
  constructor() {
    super();
    if (!NodeZipExtractor.isSupported()) {
      throw new Error(
        `Extracting a zip needs Node.js >= 26.8 (zlib.ZipFile), got ${process.version}`
      );
    }
    this.#ZipFile = zlib.ZipFile;
  }

  /** `ZipFile` is in `node:zlib` since Node.js 26.8 */
  static isSupported(): boolean {
    return typeof (zlib as Partial<typeof zlib>).ZipFile === "function";
  }

  protected async extractTo(
    zipFile: string,
    dir: string,
    glob: string | undefined
  ): Promise<void> {
    const zip = await this.#ZipFile.open(zipFile);
    try {
      for (const [name, entryPromise] of zip.entries()) {
        if (glob !== undefined && !path.matchesGlob(name, glob)) {
          continue;
        }
        const entry = await entryPromise;
        if (!entry.isFile) {
          continue;
        }
        const filePath = AbstractZipExtractor.resolveInside(dir, name);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        // the CRC-32 is checked after the last chunk: a corrupted entry
        // throws, and the temporary directory is removed
        await pipeline(entry.contentIterator(), fs.createWriteStream(filePath));
      }
    } finally {
      await zip.close();
    }
  }
}

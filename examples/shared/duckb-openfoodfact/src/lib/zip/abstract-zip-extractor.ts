import fs from "node:fs";
import path from "node:path";

import type {
  ExtractedFile,
  IZipExtractor,
  ZipExtractOptions,
} from "./zip.types.ts";

/**
 * The steps shared by the runtimes: the extraction is done in a temporary
 * directory next to the output, then the files are moved (renamed) into it.
 * The subclasses only write the entries to that directory.
 */
export abstract class AbstractZipExtractor implements IZipExtractor {
  abstract readonly runtime: "bun" | "node";

  async extract(
    zipFile: string,
    outDir: string,
    options: ZipExtractOptions = {}
  ): Promise<ExtractedFile[]> {
    const { glob, overwrite = true } = options;
    if (!fs.existsSync(zipFile)) {
      throw new Error(`The zip file doesn't exist: ${zipFile}`);
    }
    fs.mkdirSync(outDir, { recursive: true });
    // same file system as outDir: the files are moved with a rename
    const tempDir = fs.mkdtempSync(path.join(outDir, ".unzip-"));
    try {
      await this.extractTo(zipFile, tempDir, glob);
      const names = this.#listFiles(tempDir);
      const files = names.map((name) => {
        const filePath = AbstractZipExtractor.resolveInside(outDir, name);
        if (!overwrite && fs.existsSync(filePath)) {
          throw new Error(`The file already exists: ${filePath}`);
        }
        return { name, path: filePath };
      });
      return files.map(({ name, path: filePath }) => {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.renameSync(path.join(tempDir, name), filePath);
        return { name, path: filePath, size: fs.statSync(filePath).size };
      });
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  /**
   * The path of an entry in a directory.
   *
   * @throws {Error} for an entry outside of the directory (`../file`, an
   * absolute path): a crafted archive could overwrite any file ("zip slip")
   */
  static resolveInside(dir: string, name: string): string {
    const root = path.resolve(dir);
    const filePath = path.resolve(root, name);
    if (!filePath.startsWith(`${root}${path.sep}`)) {
      throw new Error(`Zip entry outside of the output directory: ${name}`);
    }
    return filePath;
  }

  /** Writes the files of the archive (matching `glob`) to `dir` */
  protected abstract extractTo(
    zipFile: string,
    dir: string,
    glob: string | undefined
  ): Promise<void>;

  /** The files in a directory, as `/` separated paths relative to it */
  #listFiles(dir: string): string[] {
    return fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        path
          .relative(dir, path.join(entry.parentPath, entry.name))
          .split(path.sep)
          .join("/")
      )
      .toSorted();
  }
}

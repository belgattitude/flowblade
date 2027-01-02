import { AbstractZipExtractor } from "./abstract-zip-extractor.ts";

/** The part of the Bun API used here, without depending on its types */
type BunArchiveApi = {
  file: (path: string) => Blob;
  Archive: new (data: Blob) => {
    extract: (dir: string, options?: { glob?: string }) => Promise<number>;
  };
};

const getBun = (): BunArchiveApi | undefined =>
  (globalThis as { Bun?: BunArchiveApi }).Bun;

/**
 * Zip extraction with the native `Bun.Archive` (tested on Bun 1.5): the
 * entries are streamed to disk, and the entries outside of the directory
 * (`../file`) are written inside of it.
 *
 * Not `archive.files()` to list them: it loads their content in memory.
 */
export class BunZipExtractor extends AbstractZipExtractor {
  readonly runtime = "bun";
  readonly #bun: BunArchiveApi;

  /** @throws {Error} outside of Bun */
  constructor() {
    super();
    const bun = getBun();
    if (bun === undefined || typeof bun.Archive !== "function") {
      throw new Error("Bun.Archive is not available in this runtime");
    }
    this.#bun = bun;
  }

  static isSupported(): boolean {
    return typeof getBun()?.Archive === "function";
  }

  protected async extractTo(
    zipFile: string,
    dir: string,
    glob: string | undefined
  ): Promise<void> {
    // a Bun.file is read lazily, not loaded in memory
    const archive = new this.#bun.Archive(this.#bun.file(zipFile));
    await archive.extract(dir, glob === undefined ? undefined : { glob });
  }
}

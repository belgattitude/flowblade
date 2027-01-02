/** A file extracted from a zip archive */
export type ExtractedFile = {
  /** path inside the archive, ie: `data/products.csv` */
  name: string;
  /** path on disk */
  path: string;
  size: number;
};

export type ZipExtractOptions = {
  /**
   * Only the entries matching this glob, ie: `*.csv` (`*` doesn't match `/`)
   */
  glob?: string;
  /**
   * Replace the files already in the output directory
   * @default true
   */
  overwrite?: boolean;
};

/**
 * Extracts the files of a zip archive to a directory, streaming the entries:
 * the archive and its files can be larger than the memory.
 */
export interface IZipExtractor {
  /** the implementation in use */
  readonly runtime: "bun" | "node";
  /**
   * Extracts the files of the archive. They're written to a temporary
   * directory first: an interrupted or corrupted extraction leaves no
   * partial file in `outDir`.
   */
  extract: (
    zipFile: string,
    outDir: string,
    options?: ZipExtractOptions
  ) => Promise<ExtractedFile[]>;
}

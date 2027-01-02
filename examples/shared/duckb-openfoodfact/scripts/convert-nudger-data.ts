import fs from "node:fs";
import path from "node:path";
import { styleText } from "node:util";

import {
  cancel,
  intro,
  log,
  note,
  outro,
  progress,
  spinner,
} from "@clack/prompts";
import prettyBytes from "pretty-bytes";

import { ZipExtractor } from "#zip-extractor";

import { CsvSchema, CsvToParquetConverter } from "../src/lib/parquet/index.ts";
import type { ExtractedFile } from "../src/lib/zip/index.ts";
import { scriptsConfig } from "./config/scripts.config.ts";

// --force: convert again, even when the parquet file is newer than the zip
const force = process.argv.includes("--force");
// the names given as arguments (ie: `isbn`), all the zips otherwise
const names = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));

type Conversion = (typeof scriptsConfig.openfoodfact.conversions)[number];
type Result = "converted" | "kept" | "missing" | "failed" | "cancelled";

const dim = (text: string) => styleText("dim", text);
const bold = (text: string) => styleText("bold", text);

/** relative to the current directory when it's inside it */
const shortPath = (file: string): string => {
  const relative = path.relative(process.cwd(), file);
  return relative.startsWith("..") ? file : relative;
};

/** 452_000 -> `7m 32s` */
const formatDuration = (ms: number): string => {
  const s = Math.round(ms / 1000);
  if (s < 60) {
    return `${s}s`;
  }
  const minutes = Math.floor(s / 60);
  return minutes < 60
    ? `${minutes}m ${s % 60}s`
    : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

/** the temporary directory of the extracted csv, removed after the conversion */
const extractDirOf = (conversion: Conversion): string =>
  path.join(path.dirname(conversion.zip), `.extract-${conversion.name}`);

/** left by a killed run, or by this one when it crashes */
const removeTemporaryFiles = (conversion: Conversion): void => {
  fs.rmSync(extractDirOf(conversion), { recursive: true, force: true });
  fs.rmSync(`${conversion.parquet}.part`, { force: true });
};

/** the parquet file is newer than the zip: already converted */
const isUpToDate = (conversion: Conversion): boolean =>
  fs.existsSync(conversion.parquet) &&
  fs.statSync(conversion.parquet).mtimeMs >=
    fs.statSync(conversion.zip).mtimeMs;

const extractCsv = async (conversion: Conversion): Promise<ExtractedFile> => {
  const extractor = new ZipExtractor();
  const s = spinner({
    indicator: "timer",
    // Ctrl+C: the exit handler removes the extracted files
    onCancel: () => process.exit(130),
  });
  s.start(`Extracting the csv ${dim(`(${extractor.runtime} unzip)`)}`);
  try {
    const files = await extractor.extract(
      conversion.zip,
      extractDirOf(conversion),
      { glob: "*.csv" }
    );
    const [csv] = files;
    if (csv === undefined || files.length > 1) {
      throw new Error(
        `Expected one csv in the zip, got ${files.length === 0 ? "none" : files.map((f) => f.name).join(", ")}`
      );
    }
    s.stop(`Extracted ${csv.name} ${dim(`(${prettyBytes(csv.size)})`)}`);
    return csv;
  } catch (error) {
    s.error(`Extraction failed: ${(error as Error).message}`);
    throw error;
  }
};

const convertCsv = async (
  conversion: Conversion,
  csv: ExtractedFile
): Promise<Result> => {
  using converter = await CsvToParquetConverter.create();
  let cancelled = false;
  const bar = progress({
    style: "heavy",
    max: 100,
    cancelMessage: "Conversion cancelled",
    // Ctrl+C: DuckDB stops the query, the partial parquet file is removed
    onCancel: () => {
      cancelled = true;
      converter.interrupt();
    },
  });
  bar.start("Converting to parquet");
  let lastStep = 0;
  try {
    const parquet = await converter.convert(csv.path, conversion.parquet, {
      schema: new CsvSchema(conversion.schema),
      onProgress: (percentage) => {
        const step = Math.floor(percentage);
        if (step > lastStep) {
          bar.advance(step - lastStep, `Converting to parquet ${step}%`);
          lastStep = step;
        }
      },
    });
    bar.stop(`Converted ${bold(parquet.rows.toLocaleString("en-US"))} rows`);
    note(
      [
        `${dim("File")}   ${shortPath(parquet.path)}`,
        `${dim("Rows")}   ${parquet.rows.toLocaleString("en-US")}`,
        `${dim("Size")}   ${prettyBytes(parquet.size)} ${dim(`(csv ${prettyBytes(csv.size)})`)}`,
        `${dim("Time")}   ${formatDuration(parquet.durationMs)}`,
      ].join("\n"),
      `${conversion.name} converted`
    );
    return "converted";
  } catch (error) {
    if (cancelled) {
      return "cancelled";
    }
    // DuckDB's csv errors end with the options of read_csv
    const message = (error as Error).message.split("\n").slice(0, 4).join("\n");
    bar.error(`Conversion failed: ${message}`);
    return "failed";
  }
};

const convert = async (conversion: Conversion): Promise<Result> => {
  log.step(bold(conversion.name));
  log.message(
    [
      `${dim("From")}  ${shortPath(conversion.zip)}`,
      `${dim("To")}    ${shortPath(conversion.parquet)}`,
    ].join("\n")
  );
  if (!fs.existsSync(conversion.zip)) {
    log.warn(
      `The zip is missing, download it first: ${dim(`download-openfoodfact-data.ts ${conversion.name}`)}`
    );
    return "missing";
  }
  if (!force && isUpToDate(conversion)) {
    log.info(
      `The parquet file is newer than the zip ${dim("(--force converts it again)")}`
    );
    return "kept";
  }
  try {
    const csv = await extractCsv(conversion);
    return await convertCsv(conversion, csv);
  } catch {
    return "failed";
  } finally {
    removeTemporaryFiles(conversion);
  }
};

// ─── main ────────────────────────────────────────────────────

const { conversions } = scriptsConfig.openfoodfact;
const unknown = names.filter((n) => !conversions.some((c) => c.name === n));
const targets =
  names.length === 0
    ? conversions
    : conversions.filter((c) => names.includes(c.name));

intro(bold(" Nudger csv to parquet "));

if (!ZipExtractor.isSupported()) {
  cancel(
    `Can't unzip on ${process.version}: run it with Node.js >= 26.8 (zlib.ZipFile) or Bun`
  );
  process.exitCode = 1;
} else if (unknown.length > 0) {
  cancel(
    `Unknown zip: ${unknown.join(", ")} (available: ${conversions.map((c) => c.name).join(", ")})`
  );
  process.exitCode = 1;
} else {
  const removeAll = () => {
    for (const target of targets) {
      removeTemporaryFiles(target);
    }
  };
  removeAll();
  process.once("exit", removeAll);

  const results = new Map<string, Result>();
  for (const target of targets) {
    const result = await convert(target);
    results.set(target.name, result);
    if (result === "cancelled") {
      break;
    }
  }

  const summary = [...results]
    .map(([name, result]) => `${name} ${result}`)
    .join(dim(" · "));
  const failed = [...results.values()].some(
    (r) => r === "failed" || r === "cancelled"
  );
  if (failed) {
    process.exitCode = 1;
  }
  outro(summary);
}

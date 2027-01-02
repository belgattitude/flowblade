import * as console from "node:console";
import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import ky from "ky";
import prettyBytes from "pretty-bytes";
import { Agent } from "undici";
import yoctoSpinner from "yocto-spinner";

import { scriptsConfig } from "./config/scripts.config";

const remoteParquet = scriptsConfig.openfoodfact.foodData.remote;
const { local: localParquet } = scriptsConfig.openfoodfact.foodData;

const PROGRESS_THROTTLE_MS = 1500;

console.log(`Will download openfoodfact data:`);
console.log(`- remoteParquetUrl: ${remoteParquet}`);
console.log(`- to: ${localParquet}`);

if (fs.existsSync(localParquet)) {
  console.log("File already exists");
  // eslint-disable-next-line unicorn/no-process-exit
  process.exit(0);
}

const downloadAgent = new Agent({
  // the idle sockets stay open: the redirects and retries skip the TLS handshake
  keepAliveTimeout: 30_000,
  keepAliveMaxTimeout: 60_000,
  allowH2: true,
});

// ky passes `dispatcher` to fetch, the DOM types of its options don't have it
const fetchOptions = { dispatcher: downloadAgent };

const downloader = ky.create({
  ...fetchOptions,
  retry: 3,
  // the file is several GB: no timeout for the whole download
  timeout: false,
});

const spinner = yoctoSpinner({ text: "Downloading food.parquet" }).start();
// written next to the final file, renamed once complete: an interrupted
// download is never taken for a complete one
const partialParquet = `${localParquet}.part`;
const startedAt = performance.now();
let lastProgressAt = 0;

try {
  const response = await downloader.get(remoteParquet, {
    onDownloadProgress: ({ percent, transferredBytes, totalBytes }) => {
      const now = performance.now();
      if (now - lastProgressAt < PROGRESS_THROTTLE_MS) {
        return;
      }
      lastProgressAt = now;
      const speed = transferredBytes / ((now - startedAt) / 1000);
      const total = totalBytes > 0 ? prettyBytes(totalBytes) : "unknown size";
      spinner.text = `Downloading (${total}) at ${prettyBytes(speed)}/s - ${Math.round(percent * 100)}%`;
    },
  });
  if (response.body === null) {
    throw new Error("The response has no body");
  }
  await pipeline(
    Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>),
    fs.createWriteStream(partialParquet)
  );
  fs.renameSync(partialParquet, localParquet);
  spinner.success(
    `Download completed (${prettyBytes(fs.statSync(localParquet).size)})`
  );
} catch (error) {
  fs.rmSync(partialParquet, { force: true });
  spinner.error(`Download failed: ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  await downloadAgent.close();
}

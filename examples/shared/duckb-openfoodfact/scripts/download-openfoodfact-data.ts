import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import { intro, log, outro, progress } from "@clack/prompts";
import ky from "ky";
import prettyBytes from "pretty-bytes";
import { Agent } from "undici";

import { scriptsConfig } from "./config/scripts.config";

const remoteParquet = scriptsConfig.openfoodfact.foodData.remote;
const { local: localParquet } = scriptsConfig.openfoodfact.foodData;

const PROGRESS_THROTTLE_MS = 1000;
// the progress bar counts in 1/1000 of the file
const PROGRESS_MAX = 1000;

intro("Download the openfoodfact data");
log.info(`From: ${remoteParquet}\nTo:   ${localParquet}`);

if (fs.existsSync(localParquet)) {
  outro("The file already exists, nothing to do");
  // eslint-disable-next-line unicorn/no-process-exit
  process.exit(0);
}

const downloadAgent = new Agent({
  // the idle sockets stay open: the redirects and retries skip the TLS handshake
  keepAliveTimeout: 30_000,
  keepAliveMaxTimeout: 60_000,
  // HTTP/1.1: undici's HTTP/2, on by default, limits this download to
  // ~1.6 MB/s, against ~11 MB/s over HTTP/1.1
  allowH2: false,
});

// ky passes `dispatcher` to fetch, the DOM types of its options don't have it
const fetchOptions = { dispatcher: downloadAgent };

const downloader = ky.create({
  ...fetchOptions,
  retry: 3,
  // the file is several GB: no timeout for the whole download
  timeout: false,
});

// Ctrl+C stops the progress bar, which aborts the download
const abortController = new AbortController();
const bar = progress({
  style: "heavy",
  max: PROGRESS_MAX,
  cancelMessage: "Download cancelled",
  onCancel: () => abortController.abort(),
});
bar.start("Connecting");

// written next to the final file, renamed once complete: an interrupted
// download is never taken for a complete one
const partialParquet = `${localParquet}.part`;
const startedAt = performance.now();
let lastProgressAt = 0;
let lastStep = 0;

try {
  const response = await downloader.get(remoteParquet, {
    signal: abortController.signal,
    onDownloadProgress: ({ percent, transferredBytes, totalBytes }) => {
      const now = performance.now();
      if (now - lastProgressAt < PROGRESS_THROTTLE_MS) {
        return;
      }
      lastProgressAt = now;
      const speed = transferredBytes / ((now - startedAt) / 1000);
      const total = totalBytes > 0 ? ` of ${prettyBytes(totalBytes)}` : "";
      const step = Math.floor(percent * PROGRESS_MAX);
      bar.advance(
        step - lastStep,
        `${prettyBytes(transferredBytes)}${total} at ${prettyBytes(speed)}/s`
      );
      lastStep = step;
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
  bar.stop(`Downloaded ${prettyBytes(fs.statSync(localParquet).size)}`);
  outro("Done");
} catch (error) {
  fs.rmSync(partialParquet, { force: true });
  if (abortController.signal.aborted) {
    outro("The partial download is removed");
  } else {
    bar.error(`Download failed: ${(error as Error).message}`);
  }
  process.exitCode = 1;
} finally {
  await downloadAgent.close();
}

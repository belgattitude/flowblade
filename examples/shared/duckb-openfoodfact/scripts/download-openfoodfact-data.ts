import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import {
  cancel,
  confirm,
  intro,
  isCancel,
  isCI,
  isTTY,
  log,
  note,
  outro,
  progress,
} from "@clack/prompts";
import ky from "ky";
import prettyBytes from "pretty-bytes";
import { Agent } from "undici";

import { scriptsConfig } from "./config/scripts.config.ts";

const remoteParquet = scriptsConfig.openfoodfact.foodData.remote;
const { local: localParquet } = scriptsConfig.openfoodfact.foodData;
// saved after each download, to know later whether the remote file changed
const localMetadataFile = `${localParquet}.json`;

const PROGRESS_THROTTLE_MS = 1000;
// the progress bar counts in 1/1000 of the file
const PROGRESS_MAX = 1000;

// --force: download again, even when the local file is up to date
const force = process.argv.includes("--force");
// no question in a CI or when the output isn't a terminal
const interactive = isTTY(process.stdout) && !isCI();

type DownloadMetadata = {
  url: string;
  etag: string | null;
  size: number;
  downloadedAt: string;
};

type RemoteInfo = {
  etag: string | null;
  size: number | null;
};

type LocalCheck = {
  changed: boolean;
  reason: string;
};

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

/** `W/"abc"` -> `abc`, to compare the etags of the HEAD and GET responses */
const normalizeEtag = (etag: string | null): string | null =>
  etag === null ? null : etag.replace(/^W\//, "").replaceAll('"', "");

const toRemoteInfo = (headers: Headers): RemoteInfo => {
  const size = Number(headers.get("content-length"));
  return {
    etag: normalizeEtag(headers.get("etag")),
    size: Number.isSafeInteger(size) && size > 0 ? size : null,
  };
};

/** The etag and size of the remote file, after the redirects */
const getRemoteInfo = async (): Promise<RemoteInfo> => {
  const response = await downloader.head(remoteParquet, {
    retry: 1,
    timeout: 15_000,
  });
  return toRemoteInfo(response.headers);
};

const readMetadata = (): DownloadMetadata | null => {
  try {
    return JSON.parse(
      fs.readFileSync(localMetadataFile, "utf8")
    ) as DownloadMetadata;
  } catch {
    return null;
  }
};

const formatDate = (date: Date): string => {
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  const ago = new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(
    -days,
    "day"
  );
  return `${date.toLocaleString()} (${ago})`;
};

const checkLocalFile = (
  localSize: number,
  metadata: DownloadMetadata | null,
  remote: RemoteInfo
): LocalCheck => {
  if (metadata !== null && metadata.url !== remoteParquet) {
    return { changed: true, reason: "It was downloaded from another url" };
  }
  if (
    metadata?.etag !== undefined &&
    metadata.etag !== null &&
    remote.etag !== null
  ) {
    return metadata.etag === remote.etag
      ? { changed: false, reason: "Same version as the remote file (etag)" }
      : { changed: true, reason: "A new version is available (etag)" };
  }
  if (remote.size === null) {
    return { changed: false, reason: "The remote size is unknown" };
  }
  // downloaded without metadata: the size is the only clue
  return localSize === remote.size
    ? { changed: false, reason: "Same size as the remote file" }
    : {
        changed: true,
        reason: `The size differs: ${prettyBytes(localSize)} here, ${prettyBytes(remote.size)} remote`,
      };
};

/** Whether to download, when the file is already there */
const shouldDownloadAgain = async (): Promise<boolean> => {
  const { size: localSize, mtime } = fs.statSync(localParquet);
  const metadata = readMetadata();
  const downloadedAt =
    metadata === null ? mtime : new Date(metadata.downloadedAt);

  let remote: RemoteInfo | null = null;
  try {
    remote = await getRemoteInfo();
  } catch (error) {
    log.warn(`Can't check the remote file: ${(error as Error).message}`);
  }
  const check =
    remote === null
      ? { changed: false, reason: "The remote file can't be checked" }
      : checkLocalFile(localSize, metadata, remote);
  const remoteSize =
    remote?.size === null || remote === null
      ? "unknown"
      : prettyBytes(remote.size);

  note(
    [
      `Downloaded:  ${formatDate(downloadedAt)}`,
      `Local size:  ${prettyBytes(localSize)}`,
      `Remote size: ${remoteSize}`,
      "",
      check.reason,
    ].join("\n"),
    "The file already exists"
  );

  if (force) {
    log.info("--force: downloading again");
    return true;
  }
  if (!interactive) {
    log.info(
      check.changed
        ? "Downloading the new version"
        : "Keeping the local file, use --force to download it again"
    );
    return check.changed;
  }
  const answer = await confirm({
    message: check.changed
      ? "Replace it with the remote file?"
      : "Download it again anyway?",
    initialValue: check.changed,
  });
  if (isCancel(answer)) {
    cancel("Cancelled");
    return false;
  }
  return answer;
};

/** Downloads next to the local file, which is only replaced once complete */
const download = async (): Promise<void> => {
  // Ctrl+C stops the progress bar, which aborts the download
  const abortController = new AbortController();
  const bar = progress({
    style: "heavy",
    max: PROGRESS_MAX,
    cancelMessage: "Download cancelled",
    onCancel: () => abortController.abort(),
  });
  bar.start("Connecting");

  // an interrupted download is never taken for a complete one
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
    const { size } = fs.statSync(localParquet);
    const metadata: DownloadMetadata = {
      url: remoteParquet,
      etag: toRemoteInfo(response.headers).etag,
      size,
      downloadedAt: new Date().toISOString(),
    };
    fs.writeFileSync(
      localMetadataFile,
      `${JSON.stringify(metadata, null, 2)}\n`
    );
    bar.stop(`Downloaded ${prettyBytes(size)}`);
    outro("Done");
  } catch (error) {
    fs.rmSync(partialParquet, { force: true });
    if (abortController.signal.aborted) {
      outro("The partial download is removed");
    } else {
      bar.error(`Download failed: ${(error as Error).message}`);
    }
    process.exitCode = 1;
  }
};

intro("Download the openfoodfact data");
log.info(`From: ${remoteParquet}\nTo:   ${localParquet}`);

try {
  if (!fs.existsSync(localParquet)) {
    await download();
  } else if (await shouldDownloadAgain()) {
    await download();
  } else {
    outro("Keeping the local file");
  }
} finally {
  await downloadAgent.close();
}

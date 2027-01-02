import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { styleText } from "node:util";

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
  spinner,
} from "@clack/prompts";
import ky from "ky";
import prettyBytes from "pretty-bytes";
import { Agent } from "undici";

import { scriptsConfig } from "./config/scripts.config.ts";

type DownloadTarget = (typeof scriptsConfig.openfoodfact.downloads)[number];

// saved after each download, to know later whether the remote file changed
const metadataFileOf = (target: DownloadTarget) => `${target.local}.json`;
// the download is written there, then renamed once checked: an interrupted
// or corrupted download never replaces the local file
const partialFileOf = (target: DownloadTarget) => `${target.local}.part`;

const PROGRESS_THROTTLE_MS = 1000;
// the progress bar counts in 1/1000 of the file
const PROGRESS_MAX = 1000;

// --force: download again, even when the local file is up to date
const force = process.argv.includes("--force");
// no question in a CI or when the output isn't a terminal
const interactive = isTTY(process.stdout) && !isCI();
// the names given as arguments (ie: `beauty`), all the files otherwise
const names = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));

type DownloadResult = "downloaded" | "kept" | "failed" | "cancelled";

type DownloadMetadata = {
  url: string;
  etag: string | null;
  sha256?: string | null;
  size: number;
  downloadedAt: string;
};

type RemoteInfo = {
  /** the sha256 on Hugging Face, otherwise the etag of the server */
  etag: string | null;
  /** to check the downloaded file, only given by Hugging Face */
  sha256: string | null;
  size: number | null;
};

type LocalCheck = {
  changed: boolean;
  reason: string;
};

const dim = (text: string) => styleText("dim", text);
const bold = (text: string) => styleText("bold", text);
const green = (text: string) => styleText("green", text);
const yellow = (text: string) => styleText("yellow", text);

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

// ─── formatting ──────────────────────────────────────────────

/** `https://huggingface.co/.../food.parquet` -> `huggingface.co › food.parquet` */
const shortUrl = (url: string): string => {
  const { host, pathname } = new URL(url);
  return `${host} ${dim("›")} ${path.basename(pathname)}`;
};

/** relative to the current directory when it's inside it */
const shortPath = (file: string): string => {
  const relative = path.relative(process.cwd(), file);
  return relative.startsWith("..") ? file : relative;
};

/** 452 -> `7m 32s` */
const formatDuration = (seconds: number): string => {
  const s = Math.round(seconds);
  if (s < 60) {
    return `${s}s`;
  }
  const minutes = Math.floor(s / 60);
  if (minutes < 60) {
    return `${minutes}m ${s % 60}s`;
  }
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

const formatDate = (date: Date): string => {
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  const ago = new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(
    -days,
    "day"
  );
  return `${date.toLocaleString()} ${dim(`(${ago})`)}`;
};

const shortHash = (hash: string): string => `${hash.slice(0, 12)}…`;

// ─── remote file ─────────────────────────────────────────────

/** `W/"abc"` -> `abc`, to compare the etags of the HEAD and GET responses */
const normalizeEtag = (etag: string | null): string | null =>
  etag === null ? null : etag.replace(/^W\//, "").replaceAll('"', "");

const toSize = (value: string | null): number | null => {
  const size = Number(value);
  return Number.isSafeInteger(size) && size > 0 ? size : null;
};

const toRemoteInfo = (headers: Headers): RemoteInfo => {
  return {
    etag: normalizeEtag(headers.get("etag")),
    sha256: null,
    size: toSize(headers.get("content-length")),
  };
};

/**
 * Hugging Face answers with a redirect to its CDN, the sha256 and the size of
 * the file are in the headers of this redirect (`x-linked-etag` is the sha256
 * of a file stored with LFS or Xet). Other servers: the headers after the
 * redirects.
 */
const getRemoteInfo = async (url: string): Promise<RemoteInfo> => {
  const options = { retry: 1, timeout: 15_000 };
  const response = await downloader.head(url, {
    ...options,
    redirect: "manual",
    throwHttpErrors: false,
  });
  const linkedEtag = normalizeEtag(response.headers.get("x-linked-etag"));
  if (linkedEtag !== null && /^[\da-f]{64}$/.test(linkedEtag)) {
    return {
      etag: linkedEtag,
      sha256: linkedEtag,
      size: toSize(response.headers.get("x-linked-size")),
    };
  }
  if (response.ok) {
    return toRemoteInfo(response.headers);
  }
  const redirected = await downloader.head(url, options);
  return toRemoteInfo(redirected.headers);
};

const checkRemoteFile = async (
  target: DownloadTarget
): Promise<RemoteInfo | null> => {
  const s = spinner();
  s.start("Checking the remote file");
  try {
    const remote = await getRemoteInfo(target.remote);
    const size =
      remote.size === null ? "unknown size" : prettyBytes(remote.size);
    const hash =
      remote.sha256 === null
        ? ""
        : dim(` · sha256 ${shortHash(remote.sha256)}`);
    s.stop(`Remote file: ${bold(size)}${hash}`);
    return remote;
  } catch (error) {
    s.error(`Can't check the remote file: ${(error as Error).message}`);
    return null;
  }
};

// ─── local file ──────────────────────────────────────────────

const readMetadata = (target: DownloadTarget): DownloadMetadata | null => {
  try {
    return JSON.parse(
      fs.readFileSync(metadataFileOf(target), "utf8")
    ) as DownloadMetadata;
  } catch {
    return null;
  }
};

const checkLocalFile = (
  target: DownloadTarget,
  localSize: number,
  metadata: DownloadMetadata | null,
  remote: RemoteInfo
): LocalCheck => {
  if (metadata !== null && metadata.url !== target.remote) {
    return { changed: true, reason: "It was downloaded from another url" };
  }
  if (
    metadata?.etag !== undefined &&
    metadata.etag !== null &&
    remote.etag !== null
  ) {
    return metadata.etag === remote.etag
      ? { changed: false, reason: "Same version as the remote file" }
      : { changed: true, reason: "A new version is available" };
  }
  if (remote.size === null) {
    return { changed: false, reason: "The remote size is unknown" };
  }
  // downloaded without metadata: the size is the only clue
  return localSize === remote.size
    ? { changed: false, reason: "Same size as the remote file" }
    : { changed: true, reason: "The size differs from the remote file" };
};

/** Whether to download, when the file is already there */
const shouldDownloadAgain = async (
  target: DownloadTarget,
  remote: RemoteInfo | null
): Promise<boolean | "cancelled"> => {
  const { size: localSize, mtime } = fs.statSync(target.local);
  const metadata = readMetadata(target);
  const downloadedAt =
    metadata === null ? mtime : new Date(metadata.downloadedAt);

  const check =
    remote === null
      ? { changed: false, reason: "The remote file can't be checked" }
      : checkLocalFile(target, localSize, metadata, remote);
  const remoteSize =
    remote?.size === null || remote === null
      ? "unknown"
      : prettyBytes(remote.size);

  note(
    [
      `${dim("Downloaded")}   ${formatDate(downloadedAt)}`,
      `${dim("Local size")}   ${prettyBytes(localSize)}`,
      `${dim("Remote size")}  ${remoteSize}`,
      "",
      check.changed ? yellow(`▲ ${check.reason}`) : green(`✓ ${check.reason}`),
    ].join("\n"),
    "The file already exists"
  );

  if (force) {
    log.info("--force: downloading again");
    return true;
  }
  if (!interactive) {
    if (check.changed) {
      log.info("Downloading the new version");
    }
    return check.changed;
  }
  const answer = await confirm({
    message: check.changed
      ? "Replace it with the remote file?"
      : "Download it again anyway?",
    initialValue: check.changed,
  });
  if (isCancel(answer)) {
    return "cancelled";
  }
  return answer;
};

// ─── download ────────────────────────────────────────────────

/** The checks of the downloaded file, before it replaces the local one */
const verifyDownload = (
  written: { size: number; sha256: string },
  expected: { size: number | null; sha256: string | null }
): string[] => {
  if (expected.size !== null && written.size !== expected.size) {
    throw new Error(
      `Incomplete download: ${written.size} bytes instead of ${expected.size}`
    );
  }
  if (expected.sha256 !== null && written.sha256 !== expected.sha256) {
    throw new Error(
      `Corrupted download: sha256 ${written.sha256} instead of ${expected.sha256}`
    );
  }
  return [
    ...(expected.size === null ? [] : ["size"]),
    ...(expected.sha256 === null ? [] : ["sha256"]),
  ];
};

const formatProgress = (
  transferred: number,
  total: number,
  elapsedSeconds: number
): string => {
  const speed = transferred / elapsedSeconds;
  if (total <= 0) {
    return `${prettyBytes(transferred)} ${dim("·")} ${prettyBytes(speed)}/s`;
  }
  const percent = Math.floor((transferred / total) * 100);
  const eta = speed > 0 ? formatDuration((total - transferred) / speed) : "…";
  return [
    bold(`${percent}%`),
    `${prettyBytes(transferred)} / ${prettyBytes(total)}`,
    `${prettyBytes(speed)}/s`,
    `${eta} left`,
  ].join(dim(" · "));
};

/** Downloads next to the local file, which is only replaced once checked */
const download = async (
  target: DownloadTarget,
  remote: RemoteInfo | null
): Promise<DownloadResult> => {
  const partialFile = partialFileOf(target);
  // Ctrl+C stops the progress bar, which aborts the download
  const abortController = new AbortController();
  const bar = progress({
    style: "heavy",
    max: PROGRESS_MAX,
    cancelMessage: "Download cancelled",
    onCancel: () => abortController.abort(),
  });
  bar.start("Connecting");

  const startedAt = performance.now();
  const elapsedSeconds = () => (performance.now() - startedAt) / 1000;
  let lastProgressAt = 0;
  let lastStep = 0;

  try {
    const response = await downloader.get(target.remote, {
      signal: abortController.signal,
      onDownloadProgress: ({ percent, transferredBytes, totalBytes }) => {
        const now = performance.now();
        if (now - lastProgressAt < PROGRESS_THROTTLE_MS) {
          return;
        }
        lastProgressAt = now;
        const step = Math.floor(percent * PROGRESS_MAX);
        bar.advance(
          step - lastStep,
          formatProgress(transferredBytes, totalBytes, elapsedSeconds())
        );
        lastStep = step;
      },
    });
    if (response.body === null) {
      throw new Error("The response has no body");
    }
    const responseInfo = toRemoteInfo(response.headers);

    // the sha256 is computed while writing: no second read of the file
    const hash = createHash("sha256");
    let size = 0;
    await pipeline(
      Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>),
      async function* checksum(chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          hash.update(chunk);
          size += chunk.length;
          yield chunk;
        }
      },
      fs.createWriteStream(partialFile)
    );
    const sha256 = hash.digest("hex");
    const verified = verifyDownload(
      { size, sha256 },
      {
        size: remote?.size ?? responseInfo.size,
        sha256: remote?.sha256 ?? null,
      }
    );
    fs.renameSync(partialFile, target.local);
    const metadata: DownloadMetadata = {
      url: target.remote,
      etag: remote?.etag ?? responseInfo.etag,
      sha256,
      size,
      downloadedAt: new Date().toISOString(),
    };
    fs.writeFileSync(
      metadataFileOf(target),
      `${JSON.stringify(metadata, null, 2)}\n`
    );

    const seconds = elapsedSeconds();
    bar.stop(`Downloaded ${bold(prettyBytes(size))}`);
    note(
      [
        `${dim("File")}      ${shortPath(target.local)}`,
        `${dim("Size")}      ${prettyBytes(size)}`,
        `${dim("sha256")}    ${shortHash(sha256)}`,
        `${dim("Checked")}   ${verified.length === 0 ? yellow("nothing to compare with") : green(`✓ ${verified.join(" and ")}`)}`,
        `${dim("Time")}      ${formatDuration(seconds)} ${dim(`(${prettyBytes(size / seconds)}/s)`)}`,
      ].join("\n"),
      `${target.name} downloaded`
    );
    return "downloaded";
  } catch (error) {
    fs.rmSync(partialFile, { force: true });
    if (abortController.signal.aborted) {
      log.warn("The partial download is removed");
      return "cancelled";
    }
    bar.error(`Download failed: ${(error as Error).message}`);
    log.warn("The partial download is removed, the local file is unchanged");
    return "failed";
  }
};

// ─── main ────────────────────────────────────────────────────

const downloadFile = async (
  target: DownloadTarget
): Promise<DownloadResult> => {
  log.step(bold(target.name));
  log.message(
    [
      `${dim("From")}  ${shortUrl(target.remote)}`,
      `${dim("To")}    ${shortPath(target.local)}`,
    ].join("\n")
  );
  const remote = await checkRemoteFile(target);
  if (fs.existsSync(target.local)) {
    const again = await shouldDownloadAgain(target, remote);
    if (again === "cancelled") {
      return "cancelled";
    }
    if (!again) {
      log.info(`Keeping the local file ${dim("(--force downloads it again)")}`);
      return "kept";
    }
  }
  return await download(target, remote);
};

const { downloads } = scriptsConfig.openfoodfact;
const unknown = names.filter((n) => !downloads.some((d) => d.name === n));
const targets =
  names.length === 0
    ? downloads
    : downloads.filter((d) => names.includes(d.name));

intro(bold(" Open Food Facts data "));

if (unknown.length > 0) {
  cancel(
    `Unknown file: ${unknown.join(", ")} (available: ${downloads.map((d) => d.name).join(", ")})`
  );
  process.exitCode = 1;
} else {
  // left by a killed run (ie: kill -9), and removed if this one crashes
  const removePartialFiles = () => {
    for (const target of targets) {
      fs.rmSync(partialFileOf(target), { force: true });
    }
  };
  removePartialFiles();
  process.once("exit", removePartialFiles);

  const results = new Map<string, DownloadResult>();
  try {
    for (const target of targets) {
      const result = await downloadFile(target);
      results.set(target.name, result);
      // Ctrl+C stops all the downloads
      if (result === "cancelled") {
        break;
      }
    }
  } finally {
    await downloadAgent.close();
  }

  const summary = [...results]
    .map(([name, result]) => {
      const text = `${name} ${result}`;
      return result === "failed" ? yellow(text) : text;
    })
    .join(dim(" · "));
  const values = [...results.values()];
  if (values.includes("cancelled")) {
    cancel(`Cancelled · ${summary}`);
  } else {
    outro(values.includes("failed") ? summary : green(summary));
  }
  if (values.some((r) => r === "failed" || r === "cancelled")) {
    process.exitCode = 1;
  }
}

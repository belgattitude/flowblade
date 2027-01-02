import path from "node:path";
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
import prettyBytes from "pretty-bytes";

import {
  type DownloadProgress,
  type DownloadTarget,
  FileDownloader,
  type LocalFileStatus,
  type RemoteFileInfo,
} from "../src/lib/download/index.ts";
import { scriptsConfig } from "./config/scripts.config.ts";

// the progress bar counts in 1/1000 of the file
const PROGRESS_MAX = 1000;

// --force: download again, even when the local file is up to date
const force = process.argv.includes("--force");
// no question in a CI or when the output isn't a terminal
const interactive = isTTY(process.stdout) && !isCI();
// the names given as arguments (ie: `beauty`), all the files otherwise
const names = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));

type Result = "downloaded" | "kept" | "failed" | "cancelled";

const statusMessages: Record<LocalFileStatus, string> = {
  "same-version": "Same version as the remote file",
  "new-version": "A new version is available",
  "same-size": "Same size as the remote file",
  "size-differs": "The size differs from the remote file",
  "other-url": "It was downloaded from another url",
  unknown: "Can't compare with the remote file",
};

// ─── formatting ──────────────────────────────────────────────

const dim = (text: string) => styleText("dim", text);
const bold = (text: string) => styleText("bold", text);
const green = (text: string) => styleText("green", text);
const yellow = (text: string) => styleText("yellow", text);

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

const formatProgress = ({
  transferredBytes,
  totalBytes,
  percent,
  bytesPerSecond,
}: DownloadProgress): string => {
  const speed = `${prettyBytes(bytesPerSecond)}/s`;
  if (totalBytes <= 0) {
    return [prettyBytes(transferredBytes), speed].join(dim(" · "));
  }
  const left =
    bytesPerSecond > 0
      ? formatDuration((totalBytes - transferredBytes) / bytesPerSecond)
      : "…";
  return [
    bold(`${Math.floor(percent * 100)}%`),
    `${prettyBytes(transferredBytes)} / ${prettyBytes(totalBytes)}`,
    speed,
    `${left} left`,
  ].join(dim(" · "));
};

// ─── steps ───────────────────────────────────────────────────

await using downloader = new FileDownloader();

const checkRemoteFile = async (
  target: DownloadTarget
): Promise<RemoteFileInfo | null> => {
  const s = spinner();
  s.start("Checking the remote file");
  try {
    const remote = await downloader.getRemoteInfo(target.remote);
    const size =
      remote.size === null ? "unknown size" : prettyBytes(remote.size);
    let hash = "";
    if (remote.sha256 !== null) {
      hash = dim(` · sha256 ${shortHash(remote.sha256)}`);
    } else if (remote.md5 !== null) {
      hash = dim(` · md5 ${shortHash(remote.md5)}`);
    }
    s.stop(`Remote file: ${bold(size)}${hash}`);
    return remote;
  } catch (error) {
    s.error(`Can't check the remote file: ${(error as Error).message}`);
    return null;
  }
};

/** Whether to download, when the file is already there */
const shouldDownloadAgain = async (
  target: DownloadTarget,
  remote: RemoteFileInfo | null
): Promise<boolean | "cancelled"> => {
  const local = downloader.getLocalInfo(target);
  const check = downloader.checkLocalFile(target, remote);
  if (local === null || check === null) {
    return true;
  }
  const message = statusMessages[check.status];
  const remoteSize =
    remote === null || remote.size === null
      ? "unknown"
      : prettyBytes(remote.size);
  note(
    [
      `${dim("Downloaded")}   ${formatDate(local.downloadedAt)}`,
      `${dim("Local size")}   ${prettyBytes(local.size)}`,
      `${dim("Remote size")}  ${remoteSize}`,
      ...(remote === null || remote.lastModified === null
        ? []
        : [`${dim("Remote date")}  ${formatDate(remote.lastModified)}`]),
      "",
      check.changed ? yellow(`▲ ${message}`) : green(`✓ ${message}`),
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
  return isCancel(answer) ? "cancelled" : answer;
};

const download = async (
  target: DownloadTarget,
  remote: RemoteFileInfo | null
): Promise<Result> => {
  // Ctrl+C stops the progress bar, which aborts the download
  const abortController = new AbortController();
  const bar = progress({
    style: "heavy",
    max: PROGRESS_MAX,
    cancelMessage: "Download cancelled",
    onCancel: () => abortController.abort(),
  });
  bar.start("Connecting");
  let lastStep = 0;

  try {
    const file = await downloader.download(target, {
      remote,
      signal: abortController.signal,
      onProgress: (p) => {
        const step = Math.floor(p.percent * PROGRESS_MAX);
        bar.advance(step - lastStep, formatProgress(p));
        lastStep = step;
      },
    });
    const seconds = file.durationMs / 1000;
    const checked =
      file.checks.length === 0
        ? yellow("nothing to compare with")
        : green(`✓ ${file.checks.join(", ")}`);
    bar.stop(`Downloaded ${bold(prettyBytes(file.size))}`);
    note(
      [
        `${dim("File")}      ${shortPath(target.local)}`,
        `${dim("Size")}      ${prettyBytes(file.size)}`,
        `${dim("sha256")}    ${shortHash(file.sha256)}`,
        `${dim("Checked")}   ${checked}`,
        `${dim("Time")}      ${formatDuration(seconds)} ${dim(`(${prettyBytes(file.size / seconds)}/s)`)}`,
      ].join("\n"),
      `${target.name} downloaded`
    );
    return "downloaded";
  } catch (error) {
    if (abortController.signal.aborted) {
      log.warn("The partial download is removed");
      return "cancelled";
    }
    bar.error(`Download failed: ${(error as Error).message}`);
    log.warn("The partial download is removed, the local file is unchanged");
    return "failed";
  }
};

const downloadFile = async (target: DownloadTarget): Promise<Result> => {
  log.step(bold(target.name));
  log.message(
    [
      `${dim("From")}  ${shortUrl(target.remote)}`,
      `${dim("To")}    ${shortPath(target.local)}`,
    ].join("\n")
  );
  const remote = await checkRemoteFile(target);
  const again = await shouldDownloadAgain(target, remote);
  if (again === "cancelled") {
    return "cancelled";
  }
  if (!again) {
    log.info(`Keeping the local file ${dim("(--force downloads it again)")}`);
    return "kept";
  }
  return await download(target, remote);
};

// ─── main ────────────────────────────────────────────────────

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
      downloader.removePartialFile(target);
    }
  };
  removePartialFiles();
  process.once("exit", removePartialFiles);

  const results = new Map<string, Result>();
  for (const target of targets) {
    const result = await downloadFile(target);
    results.set(target.name, result);
    // Ctrl+C stops all the downloads
    if (result === "cancelled") {
      break;
    }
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

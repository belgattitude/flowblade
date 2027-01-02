import { createHash } from "node:crypto";
import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import ky, { type KyInstance } from "ky";
import { Agent, fetch as undiciFetch } from "undici";

import {
  compareWithRemote,
  toRemoteFileInfo,
  verifyDownload,
} from "./download-utils.ts";
import type {
  DownloadedFile,
  DownloadMetadata,
  DownloadOptions,
  DownloadTarget,
  LocalFileCheck,
  LocalFileInfo,
  RemoteFileInfo,
} from "./download.types.ts";

export type FileDownloaderOptions = {
  /**
   * Retries of a request that fails before the download starts
   * @default 3
   */
  retry?: number;
  /**
   * Timeout of the requests that only read the headers, in milliseconds
   * @default 15_000
   */
  headTimeoutMs?: number;
};

/**
 * Downloads large files, checks them with the size, sha256 or md5 given by
 * the server (Hugging Face gives the sha256, S3 the md5 of most files), and keeps a metadata file next to them to
 * know later whether the remote file changed.
 *
 * The download is written to `<file>.part` and only replaces the local file
 * once checked: an interrupted or corrupted download never replaces it.
 *
 * @example
 * ```typescript
 * await using downloader = new FileDownloader();
 * const target = { name: "beauty", remote: "https://...", local: "./data/beauty.parquet" };
 * const remote = await downloader.getRemoteInfo(target.remote);
 * if (downloader.checkLocalFile(target, remote)?.changed !== false) {
 *   const file = await downloader.download(target, { remote });
 * }
 * ```
 */
/**
 * The fetch of ky, with the undici of this package: the `fetch` of Node 22
 * and 24 bundles an older undici, which rejects the `Agent` of undici 8
 * ("invalid onRequestStart method"). undici's `fetch` can't read the
 * `Request` built by ky, its fields are passed instead: enough for the HEAD
 * and GET requests of the downloader, not for a request with a body.
 */
const createFetch =
  (dispatcher: Agent): typeof fetch =>
  async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const response = await undiciFetch(request.url, {
      method: request.method,
      headers: [...request.headers],
      redirect: request.redirect,
      signal: request.signal,
      dispatcher,
    });
    return response as unknown as Response;
  };

export class FileDownloader implements AsyncDisposable {
  readonly #agent: Agent;
  readonly #ky: KyInstance;
  readonly #headTimeoutMs: number;

  constructor(options: FileDownloaderOptions = {}) {
    this.#headTimeoutMs = options.headTimeoutMs ?? 15_000;
    this.#agent = new Agent({
      // the idle sockets stay open: the redirects and retries skip the TLS handshake
      keepAliveTimeout: 30_000,
      keepAliveMaxTimeout: 60_000,
      // HTTP/1.1: undici's HTTP/2, on by default, limits a download from
      // Hugging Face to ~1.6 MB/s, against ~11 MB/s over HTTP/1.1
      allowH2: false,
    });
    this.#ky = ky.create({
      fetch: createFetch(this.#agent),
      retry: options.retry ?? 3,
      // the files can be several GB: no timeout for the whole download
      timeout: false,
    });
  }

  /** The file where the download is written before being checked */
  static partialFileOf(target: DownloadTarget): string {
    return `${target.local}.part`;
  }

  /** The metadata saved after each download */
  static metadataFileOf(target: DownloadTarget): string {
    return `${target.local}.json`;
  }

  /**
   * The etag, size and sha256 of the remote file, without downloading it.
   * The redirect of Hugging Face has the sha256 and the size, for the other
   * servers the headers after the redirects are used.
   */
  async getRemoteInfo(url: string): Promise<RemoteFileInfo> {
    const options = { retry: 1, timeout: this.#headTimeoutMs };
    const response = await this.#ky.head(url, {
      ...options,
      redirect: "manual",
      throwHttpErrors: false,
    });
    const info = toRemoteFileInfo(response.headers);
    if (info.sha256 !== null || response.ok) {
      return info;
    }
    const redirected = await this.#ky.head(url, options);
    return toRemoteFileInfo(redirected.headers);
  }

  /** The local file and its metadata, `null` when there's no local file */
  getLocalInfo(target: DownloadTarget): LocalFileInfo | null {
    if (!fs.existsSync(target.local)) {
      return null;
    }
    const { size, mtime } = fs.statSync(target.local);
    const metadata = this.#readMetadata(target);
    return {
      size,
      downloadedAt: metadata === null ? mtime : new Date(metadata.downloadedAt),
      metadata,
    };
  }

  /**
   * Compares the local file with the remote one (`null`: not reachable),
   * `null` when there's no local file.
   */
  checkLocalFile(
    target: DownloadTarget,
    remote: RemoteFileInfo | null
  ): LocalFileCheck | null {
    const local = this.getLocalInfo(target);
    return local === null
      ? null
      : compareWithRemote(target.remote, local, remote);
  }

  /**
   * Downloads the file, checks it, then replaces the local file and saves its
   * metadata. On failure, the partial download is removed and the local file
   * is unchanged.
   *
   * @throws {DownloadVerificationError} when the size, the sha256 or the md5 differs
   */
  async download(
    target: DownloadTarget,
    options: DownloadOptions = {}
  ): Promise<DownloadedFile> {
    const { remote = null, signal, onProgress } = options;
    const progressIntervalMs = options.progressIntervalMs ?? 1000;
    const partialFile = FileDownloader.partialFileOf(target);
    const startedAt = performance.now();
    let lastProgressAt = Number.NEGATIVE_INFINITY;

    try {
      const response = await this.#ky.get(target.remote, {
        signal,
        onDownloadProgress: ({ percent, transferredBytes, totalBytes }) => {
          const now = performance.now();
          if (
            onProgress === undefined ||
            now - lastProgressAt < progressIntervalMs
          ) {
            return;
          }
          lastProgressAt = now;
          const seconds = (now - startedAt) / 1000;
          onProgress({
            transferredBytes,
            totalBytes,
            percent: totalBytes > 0 ? percent : 0,
            bytesPerSecond: seconds > 0 ? transferredBytes / seconds : 0,
          });
        },
      });
      if (response.body === null) {
        throw new Error("The response has no body");
      }
      const responseInfo = toRemoteFileInfo(response.headers);

      // the hashes are computed while writing: no second read of the file
      const sha256Hash = createHash("sha256");
      const md5Hash = createHash("md5");
      let size = 0;
      await pipeline(
        Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>),
        async function* checksum(chunks: AsyncIterable<Buffer>) {
          for await (const chunk of chunks) {
            sha256Hash.update(chunk);
            md5Hash.update(chunk);
            size += chunk.length;
            yield chunk;
          }
        },
        fs.createWriteStream(partialFile)
      );
      const sha256 = sha256Hash.digest("hex");
      const md5 = md5Hash.digest("hex");
      const checks = verifyDownload(
        { size, sha256, md5 },
        {
          size: remote?.size ?? responseInfo.size,
          sha256: remote?.sha256 ?? null,
          md5: remote?.md5 ?? responseInfo.md5,
        }
      );

      const metadata: DownloadMetadata = {
        url: target.remote,
        etag: remote?.etag ?? responseInfo.etag,
        sha256,
        size,
        downloadedAt: new Date().toISOString(),
      };
      // the metadata is written before replacing the local file: a failure
      // (permissions, full disk...) leaves the previous file and metadata
      const metadataFile = FileDownloader.metadataFileOf(target);
      fs.writeFileSync(
        `${metadataFile}.part`,
        `${JSON.stringify(metadata, null, 2)}\n`
      );
      fs.rmSync(metadataFile, { force: true });
      fs.renameSync(partialFile, target.local);
      fs.renameSync(`${metadataFile}.part`, metadataFile);
      return {
        size,
        sha256,
        md5,
        checks,
        durationMs: performance.now() - startedAt,
        metadata,
      };
    } catch (error) {
      this.removePartialFile(target);
      throw error;
    }
  }

  /** Removes the partial download, ie: left by a killed process */
  removePartialFile(target: DownloadTarget): void {
    fs.rmSync(FileDownloader.partialFileOf(target), { force: true });
    fs.rmSync(`${FileDownloader.metadataFileOf(target)}.part`, {
      force: true,
    });
  }

  /** Closes the connections kept open */
  async close(): Promise<void> {
    await this.#agent.close();
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  #readMetadata(target: DownloadTarget): DownloadMetadata | null {
    try {
      return JSON.parse(
        fs.readFileSync(FileDownloader.metadataFileOf(target), "utf8")
      ) as DownloadMetadata;
    } catch {
      return null;
    }
  }
}

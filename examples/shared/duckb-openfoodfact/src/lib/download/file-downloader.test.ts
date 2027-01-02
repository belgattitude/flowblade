// @vitest-environment node
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { DownloadVerificationError } from "./download-utils.ts";
import type { DownloadProgress, DownloadTarget } from "./download.types.ts";
import { FileDownloader } from "./file-downloader.ts";

const content = Buffer.from("x".repeat(100_000));
const sha256 = createHash("sha256").update(content).digest("hex");
const md5 = createHash("md5").update(content).digest("hex");

const linkedHeaders = (etag: string) => {
  return {
    location: "/cdn",
    "x-linked-etag": `"${etag}"`,
    "x-linked-size": String(content.length),
  };
};

/**
 * Like Hugging Face: `/resolve/*` redirects to `/cdn` with the sha256 and the
 * size of the file in `x-linked-etag` and `x-linked-size`.
 */
const handleRequest = (req: IncomingMessage, res: ServerResponse): void => {
  switch (req.url ?? "") {
    case "/resolve/ok": {
      res.writeHead(302, linkedHeaders(sha256));
      res.end();
      break;
    }
    case "/resolve/corrupted": {
      res.writeHead(302, linkedHeaders("0".repeat(64)));
      res.end();
      break;
    }
    case "/cdn":
    case "/plain": {
      res.writeHead(200, {
        "content-length": content.length,
        etag: '"cdn-etag"',
        "last-modified": "Sun, 27 Dec 2026 17:21:24 GMT",
      });
      res.end(req.method === "HEAD" ? undefined : content);
      break;
    }
    // like S3: the etag of a file uploaded in one part is its md5
    case "/s3/ok":
    case "/s3/corrupted": {
      res.writeHead(200, {
        "content-length": content.length,
        etag: req.url === "/s3/ok" ? `"${md5}"` : `"${"0".repeat(32)}"`,
      });
      res.end(req.method === "HEAD" ? undefined : content);
      break;
    }
    case "/truncated": {
      // announces more bytes than sent, then closes the connection
      res.writeHead(200, { "content-length": content.length * 2 });
      res.write(content);
      setTimeout(() => {
        res.destroy();
      }, 50);
      break;
    }
    default: {
      res.writeHead(404);
      res.end();
    }
  }
};

describe("FileDownloader", () => {
  const server: Server = createServer(handleRequest);
  let baseUrl: string;
  let dir: string;
  let downloader: FileDownloader;

  const targetOf = (urlPath: string): DownloadTarget => {
    return {
      name: "test",
      remote: `${baseUrl}${urlPath}`,
      local: path.join(dir, "file.parquet"),
    };
  };

  beforeAll(async () => {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "file-downloader-"));
    downloader = new FileDownloader({ retry: 0 });
  });

  afterEach(async () => {
    await downloader.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  afterAll(async () => {
    server.close();
    await once(server, "close");
  });

  it("reads the sha256 and the size of a Hugging Face redirect", async () => {
    await expect(
      downloader.getRemoteInfo(`${baseUrl}/resolve/ok`)
    ).resolves.toStrictEqual({
      etag: sha256,
      sha256,
      md5: null,
      size: content.length,
      lastModified: null,
    });
  });

  it("reads the etag and the size of another server", async () => {
    await expect(
      downloader.getRemoteInfo(`${baseUrl}/plain`)
    ).resolves.toStrictEqual({
      etag: "cdn-etag",
      sha256: null,
      md5: null,
      size: content.length,
      lastModified: new Date("2026-12-27T17:21:24.000Z"),
    });
  });

  it("downloads and checks the file, then saves its metadata", async () => {
    const target = targetOf("/resolve/ok");
    const remote = await downloader.getRemoteInfo(target.remote);
    const progresses: DownloadProgress[] = [];
    const file = await downloader.download(target, {
      remote,
      onProgress: (p) => {
        progresses.push(p);
      },
      progressIntervalMs: 0,
    });

    expect(file).toMatchObject({
      size: content.length,
      sha256,
      md5,
      checks: ["size", "sha256"],
    });
    expect(fs.readFileSync(target.local)).toStrictEqual(content);
    expect(fs.existsSync(FileDownloader.partialFileOf(target))).toBe(false);
    expect(progresses.at(-1)?.totalBytes).toBe(content.length);
    expect(downloader.getLocalInfo(target)?.metadata).toMatchObject({
      url: target.remote,
      etag: sha256,
      sha256,
      size: content.length,
    });
    expect(downloader.checkLocalFile(target, remote)).toStrictEqual({
      status: "same-version",
      changed: false,
    });
  });

  it("keeps the local file when the sha256 differs", async () => {
    const target = targetOf("/resolve/corrupted");
    fs.writeFileSync(target.local, "previous");
    const remote = await downloader.getRemoteInfo(target.remote);
    const result = downloader.download(target, { remote });

    await expect(result).rejects.toBeInstanceOf(DownloadVerificationError);
    await expect(result).rejects.toThrow(/^Corrupted download/);
    expect(fs.readFileSync(target.local, "utf8")).toBe("previous");
    expect(fs.existsSync(FileDownloader.partialFileOf(target))).toBe(false);
    expect(fs.existsSync(FileDownloader.metadataFileOf(target))).toBe(false);
  });

  it("checks the md5 given as etag", async () => {
    const target = targetOf("/s3/ok");
    const remote = await downloader.getRemoteInfo(target.remote);

    expect(remote.md5).toBe(md5);
    await expect(
      downloader.download(target, { remote })
    ).resolves.toMatchObject({ checks: ["size", "md5"] });
  });

  it("keeps the local file when the md5 differs", async () => {
    const target = targetOf("/s3/corrupted");
    fs.writeFileSync(target.local, "previous");
    const remote = await downloader.getRemoteInfo(target.remote);

    await expect(downloader.download(target, { remote })).rejects.toThrow(
      /^Corrupted download: md5/
    );
    expect(fs.readFileSync(target.local, "utf8")).toBe("previous");
    expect(fs.existsSync(FileDownloader.partialFileOf(target))).toBe(false);
  });

  it("keeps the local file when the metadata can't be written", async () => {
    const target = targetOf("/resolve/ok");
    fs.writeFileSync(target.local, "previous");
    // a directory can't be replaced by the metadata file
    fs.mkdirSync(path.join(FileDownloader.metadataFileOf(target), "child"), {
      recursive: true,
    });
    const remote = await downloader.getRemoteInfo(target.remote);

    await expect(downloader.download(target, { remote })).rejects.toThrow(
      /EISDIR/
    );
    expect(fs.readFileSync(target.local, "utf8")).toBe("previous");
    expect(fs.existsSync(FileDownloader.partialFileOf(target))).toBe(false);
    expect(fs.existsSync(`${FileDownloader.metadataFileOf(target)}.part`)).toBe(
      false
    );
  });

  it("removes the partial file of an interrupted download", async () => {
    const target = targetOf("/truncated");

    await expect(downloader.download(target)).rejects.toThrow(/terminated/);
    expect(fs.existsSync(target.local)).toBe(false);
    expect(fs.existsSync(FileDownloader.partialFileOf(target))).toBe(false);
  });

  it("removes the partial file of an aborted download", async () => {
    const target = targetOf("/resolve/ok");

    await expect(
      downloader.download(target, { signal: AbortSignal.abort() })
    ).rejects.toThrow(/aborted/);
    expect(fs.existsSync(target.local)).toBe(false);
    expect(fs.existsSync(FileDownloader.partialFileOf(target))).toBe(false);
  });

  it("returns null for a missing local file", () => {
    const target = targetOf("/resolve/ok");

    expect(downloader.getLocalInfo(target)).toBeNull();
    expect(downloader.checkLocalFile(target, null)).toBeNull();
  });
});

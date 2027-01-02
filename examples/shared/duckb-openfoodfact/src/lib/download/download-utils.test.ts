import {
  compareWithRemote,
  DownloadVerificationError,
  normalizeEtag,
  toRemoteFileInfo,
  verifyDownload,
} from "./download-utils.ts";

const sha256 = "a".repeat(64);
const md5 = "d".repeat(32);
const url = "https://example.com/food.parquet";

describe("normalizeEtag", () => {
  it("removes the quotes and the weak prefix", () => {
    expect(normalizeEtag('W/"abc"')).toBe("abc");
    expect(normalizeEtag('"abc"')).toBe("abc");
    expect(normalizeEtag(null)).toBeNull();
  });
});

describe("toRemoteFileInfo", () => {
  it("reads the sha256 and the size of a Hugging Face redirect", () => {
    const headers = new Headers({
      "x-linked-etag": `"${sha256}"`,
      "x-linked-size": "1000",
      "content-length": "12",
      etag: '"other"',
    });

    expect(toRemoteFileInfo(headers)).toStrictEqual({
      etag: sha256,
      sha256,
      md5: null,
      size: 1000,
      lastModified: null,
    });
  });

  it("falls back to the etag and the content-length", () => {
    const headers = new Headers({
      "content-length": "12",
      etag: '"abc"',
      "last-modified": "Sun, 27 Dec 2026 17:21:24 GMT",
    });

    expect(toRemoteFileInfo(headers)).toStrictEqual({
      etag: "abc",
      sha256: null,
      md5: null,
      size: 12,
      lastModified: new Date("2026-12-27T17:21:24.000Z"),
    });
  });

  it("ignores an x-linked-etag that isn't a sha256 (git sha1)", () => {
    const headers = new Headers({ "x-linked-etag": '"abc123"' });

    expect(toRemoteFileInfo(headers).sha256).toBeNull();
  });

  it("takes an etag of 32 hex characters as the md5", () => {
    expect(toRemoteFileInfo(new Headers({ etag: `"${md5}"` })).md5).toBe(md5);
    // S3 multipart upload: not the md5 of the file
    expect(
      toRemoteFileInfo(new Headers({ etag: `"${md5}-7"` })).md5
    ).toBeNull();
  });

  it("ignores an invalid last-modified", () => {
    const headers = new Headers({ "last-modified": "not a date" });

    expect(toRemoteFileInfo(headers).lastModified).toBeNull();
  });
});

describe("compareWithRemote", () => {
  const metadata = {
    url,
    etag: sha256,
    size: 1000,
    downloadedAt: "2026-12-01T00:00:00.000Z",
  };
  const remote = {
    etag: sha256,
    sha256,
    md5: null,
    size: 1000,
    lastModified: null,
  };

  it("compares the etags when the metadata has one", () => {
    expect(
      compareWithRemote(url, { size: 1000, metadata }, remote)
    ).toStrictEqual({ status: "same-version", changed: false });
    expect(
      compareWithRemote(
        url,
        { size: 1000, metadata },
        { ...remote, etag: "b".repeat(64) }
      )
    ).toStrictEqual({ status: "new-version", changed: true });
  });

  it("compares the sha256 before the etags", () => {
    // downloaded while the HEAD failed: the etag of the CDN was saved
    const cdnMetadata = { ...metadata, etag: "cdn-etag", sha256 };

    expect(
      compareWithRemote(url, { size: 1000, metadata: cdnMetadata }, remote)
    ).toStrictEqual({ status: "same-version", changed: false });
    expect(
      compareWithRemote(
        url,
        { size: 1000, metadata: cdnMetadata },
        { ...remote, etag: "b".repeat(64), sha256: "b".repeat(64) }
      )
    ).toStrictEqual({ status: "new-version", changed: true });
  });

  it("detects a local file changed since its download", () => {
    expect(compareWithRemote(url, { size: 1, metadata }, remote)).toStrictEqual(
      { status: "size-differs", changed: true }
    );
    expect(compareWithRemote(url, { size: 1, metadata }, null)).toStrictEqual({
      status: "size-differs",
      changed: true,
    });
  });

  it("detects a size that differs from the remote one with the same etag", () => {
    expect(
      compareWithRemote(
        url,
        { size: 999, metadata: { ...metadata, size: 999 } },
        remote
      )
    ).toStrictEqual({ status: "size-differs", changed: true });
  });

  it("compares the sizes without metadata", () => {
    expect(
      compareWithRemote(url, { size: 1000, metadata: null }, remote)
    ).toStrictEqual({ status: "same-size", changed: false });
    expect(
      compareWithRemote(url, { size: 999, metadata: null }, remote)
    ).toStrictEqual({ status: "size-differs", changed: true });
  });

  it("detects a file downloaded from another url", () => {
    expect(
      compareWithRemote(
        url,
        { size: 1000, metadata: { ...metadata, url: "https://other" } },
        remote
      )
    ).toStrictEqual({ status: "other-url", changed: true });
  });

  it("keeps the file when the remote file is unknown", () => {
    expect(
      compareWithRemote(url, { size: 1000, metadata }, null)
    ).toStrictEqual({ status: "unknown", changed: false });
    expect(
      compareWithRemote(
        url,
        { size: 1000, metadata: null },
        { etag: null, sha256: null, md5: null, size: null, lastModified: null }
      )
    ).toStrictEqual({ status: "unknown", changed: false });
  });
});

describe("verifyDownload", () => {
  const written = { size: 10, sha256, md5 };
  const none = { size: null, sha256: null, md5: null };

  it("returns the checks done", () => {
    expect(verifyDownload(written, { size: 10, sha256, md5 })).toStrictEqual([
      "size",
      "sha256",
      "md5",
    ]);
    expect(verifyDownload(written, { ...none, size: 10 })).toStrictEqual([
      "size",
    ]);
    expect(verifyDownload(written, { ...none, md5 })).toStrictEqual(["md5"]);
    expect(verifyDownload(written, none)).toStrictEqual([]);
  });

  it("throws on a size, sha256 or md5 mismatch", () => {
    const incomplete = () => verifyDownload(written, { ...none, size: 11 });

    expect(incomplete).toThrow(DownloadVerificationError);
    expect(incomplete).toThrow("Incomplete download: 10 bytes instead of 11");
    expect(() =>
      verifyDownload(written, { ...none, sha256: "b".repeat(64) })
    ).toThrow(/^Corrupted download: sha256/);
    expect(() =>
      verifyDownload(written, { ...none, md5: "c".repeat(32) })
    ).toThrow(/^Corrupted download: md5/);
  });
});

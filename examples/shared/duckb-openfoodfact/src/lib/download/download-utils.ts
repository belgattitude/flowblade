import type {
  DownloadCheck,
  DownloadMetadata,
  LocalFileCheck,
  RemoteFileInfo,
} from "./download.types.ts";

/** The downloaded file isn't the remote one: incomplete or corrupted */
export class DownloadVerificationError extends Error {
  readonly check: DownloadCheck;
  constructor(check: DownloadCheck, message: string) {
    super(message);
    this.name = "DownloadVerificationError";
    this.check = check;
  }
}

/** `W/"abc"` -> `abc`, to compare the etags of the HEAD and GET responses */
export const normalizeEtag = (etag: string | null): string | null =>
  etag === null ? null : etag.replace(/^W\//, "").replaceAll('"', "");

/** A positive size from a header, `null` when missing or invalid */
export const toSize = (value: string | null): number | null => {
  if (value === null) {
    return null;
  }
  const size = Number(value);
  return Number.isSafeInteger(size) && size > 0 ? size : null;
};

/** A date from a header, `null` when missing or invalid */
export const toDate = (value: string | null): Date | null => {
  if (value === null) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const SHA256_REGEXP = /^[\da-f]{64}$/;
// a S3 etag is the md5 of a file uploaded in one part, and `<md5>-<parts>`
// for a multipart upload: only the first one can be checked
const MD5_REGEXP = /^[\da-f]{32}$/;

/**
 * The info of the remote file in the headers of a response. Hugging Face puts
 * the sha256 and the size in the headers of its redirect to the CDN:
 * `x-linked-etag` is the sha256 of a file stored with LFS or Xet. An etag of
 * 32 hex characters is taken as the md5 of the file (S3, one part upload).
 */
export const toRemoteFileInfo = (headers: Headers): RemoteFileInfo => {
  const linkedEtag = normalizeEtag(headers.get("x-linked-etag"));
  if (linkedEtag !== null && SHA256_REGEXP.test(linkedEtag)) {
    return {
      etag: linkedEtag,
      sha256: linkedEtag,
      md5: null,
      size: toSize(headers.get("x-linked-size")),
      lastModified: toDate(headers.get("last-modified")),
    };
  }
  const etag = normalizeEtag(headers.get("etag"));
  return {
    etag,
    sha256: null,
    md5: etag !== null && MD5_REGEXP.test(etag) ? etag : null,
    size: toSize(headers.get("content-length")),
    lastModified: toDate(headers.get("last-modified")),
  };
};

/**
 * The version of each side: the sha256 when both have one (the local one is
 * computed during the download), otherwise the etags. `null` when they can't
 * be compared.
 */
const isSameVersion = (
  metadata: DownloadMetadata,
  remote: RemoteFileInfo
): boolean | null => {
  const localSha256 = metadata.sha256 ?? null;
  if (localSha256 !== null && remote.sha256 !== null) {
    return localSha256 === remote.sha256;
  }
  if (metadata.etag !== null && remote.etag !== null) {
    return metadata.etag === remote.etag;
  }
  return null;
};

/** Whether the local file is the remote one */
export const compareWithRemote = (
  url: string,
  local: { size: number; metadata: DownloadMetadata | null },
  remote: RemoteFileInfo | null
): LocalFileCheck => {
  const { size, metadata } = local;
  if (metadata !== null && metadata.url !== url) {
    return { status: "other-url", changed: true };
  }
  // changed since its download, ie: truncated
  if (metadata !== null && metadata.size !== size) {
    return { status: "size-differs", changed: true };
  }
  if (remote === null) {
    return { status: "unknown", changed: false };
  }
  const sizeDiffers = remote.size !== null && size !== remote.size;
  const sameVersion =
    metadata === null ? null : isSameVersion(metadata, remote);
  if (sameVersion === false) {
    return { status: "new-version", changed: true };
  }
  if (sizeDiffers) {
    return { status: "size-differs", changed: true };
  }
  if (sameVersion === true) {
    return { status: "same-version", changed: false };
  }
  // downloaded without metadata: the size is the only clue
  return remote.size === null
    ? { status: "unknown", changed: false }
    : { status: "same-size", changed: false };
};

/**
 * Compares the downloaded file with what the server announced, returns the
 * checks done.
 *
 * @throws {DownloadVerificationError} when the size, the sha256 or the md5 differs
 */
export const verifyDownload = (
  written: { size: number; sha256: string; md5: string },
  expected: { size: number | null; sha256: string | null; md5: string | null }
): DownloadCheck[] => {
  if (expected.size !== null && written.size !== expected.size) {
    throw new DownloadVerificationError(
      "size",
      `Incomplete download: ${written.size} bytes instead of ${expected.size}`
    );
  }
  if (expected.sha256 !== null && written.sha256 !== expected.sha256) {
    throw new DownloadVerificationError(
      "sha256",
      `Corrupted download: sha256 ${written.sha256} instead of ${expected.sha256}`
    );
  }
  if (expected.md5 !== null && written.md5 !== expected.md5) {
    throw new DownloadVerificationError(
      "md5",
      `Corrupted download: md5 ${written.md5} instead of ${expected.md5}`
    );
  }
  return [
    ...(expected.size === null ? [] : (["size"] as const)),
    ...(expected.sha256 === null ? [] : (["sha256"] as const)),
    ...(expected.md5 === null ? [] : (["md5"] as const)),
  ];
};

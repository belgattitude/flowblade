/** A remote file and where to save it */
export type DownloadTarget = {
  /** for the messages, ie: "food" */
  name: string;
  /** url of the remote file */
  remote: string;
  /** path of the local file */
  local: string;
};

/** What the server tells about the remote file, without downloading it */
export type RemoteFileInfo = {
  /** the sha256 on Hugging Face, otherwise the etag of the server */
  etag: string | null;
  /** to check the downloaded file, only given by Hugging Face */
  sha256: string | null;
  /**
   * to check the downloaded file: the etag when it's a md5 (32 hex
   * characters), ie: a file uploaded to S3 in one part
   */
  md5: string | null;
  size: number | null;
  /** from `last-modified`, Hugging Face doesn't give it */
  lastModified: Date | null;
};

/** Saved next to the local file after each download (`<file>.json`) */
export type DownloadMetadata = {
  url: string;
  etag: string | null;
  sha256?: string | null;
  size: number;
  /** ISO date */
  downloadedAt: string;
};

export type LocalFileInfo = {
  size: number;
  /** from the metadata, or the modification time of a file without metadata */
  downloadedAt: Date;
  metadata: DownloadMetadata | null;
};

/**
 * How the local file compares with the remote one:
 * - `same-version` / `new-version`: the etags (sha256 on Hugging Face) are compared
 * - `same-size` / `size-differs`: no metadata, ie: downloaded by another tool
 * - `other-url`: downloaded from another url
 * - `unknown`: nothing to compare with (remote file not reachable, no size)
 */
export type LocalFileStatus =
  | "same-version"
  | "new-version"
  | "same-size"
  | "size-differs"
  | "other-url"
  | "unknown";

export type LocalFileCheck = {
  status: LocalFileStatus;
  /** the remote file is another one: download it again */
  changed: boolean;
};

export type DownloadProgress = {
  transferredBytes: number;
  /** 0 when the server doesn't give the size */
  totalBytes: number;
  /** between 0 and 1, 0 when the size is unknown */
  percent: number;
  /** average since the start of the download */
  bytesPerSecond: number;
};

export type DownloadOptions = {
  /** from `getRemoteInfo()`: the expected size, sha256 and md5 */
  remote?: RemoteFileInfo | null;
  signal?: AbortSignal;
  onProgress?: (progress: DownloadProgress) => void;
  /**
   * Minimum time between two `onProgress` calls
   * @default 1000
   */
  progressIntervalMs?: number;
};

/** What was compared with the remote file */
export type DownloadCheck = "size" | "sha256" | "md5";

export type DownloadedFile = {
  size: number;
  sha256: string;
  md5: string;
  /** empty when the server gave neither the size, the sha256 nor the md5 */
  checks: DownloadCheck[];
  durationMs: number;
  metadata: DownloadMetadata;
};

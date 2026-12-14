import "server-only";
import fs from "node:fs";
import os from "node:os";
import nodePath from "node:path";

export type StorageKind = "local" | "network";

export interface StorageVolume {
  /** What the app uses it for */
  label: string;
  path: string;
  /** False when the directory does not exist (yet) */
  exists: boolean;
  /**
   * Existing parent the figures come from when the directory does not exist:
   * the disk it would be created on. Null when it exists or none was found
   */
  measuredPath: string | null;
  /** Why the figures could not be read, e.g. a permission or a dropped mount */
  error: string | null;
  totalBytes: number;
  freeBytes: number;
  /** e.g. "nfs", "ext4", null when unknown (not Linux) */
  fsType: string | null;
  kind: StorageKind | null;
}

/** Linux statfs(2) f_type magic numbers */
const LINUX_FS_TYPES: ReadonlyMap<number, { name: string; kind: StorageKind }> =
  new Map([
    [0x69_69, { name: "nfs", kind: "network" }],
    [0x51_7b, { name: "smb", kind: "network" }],
    [0xff_53_4d_42, { name: "cifs", kind: "network" }],
    [0xfe_53_4d_42, { name: "smb2", kind: "network" }],
    // blobfuse and other FUSE mounts: usually remote on Azure
    [0x65_73_55_46, { name: "fuse", kind: "network" }],
    [0xef_53, { name: "ext4", kind: "local" }],
    [0x58_46_53_42, { name: "xfs", kind: "local" }],
    [0x91_23_68_3e, { name: "btrfs", kind: "local" }],
    [0x79_4c_76_30, { name: "overlay", kind: "local" }],
    [0x01_02_19_94, { name: "tmpfs", kind: "local" }],
  ]);

export const getLinuxFsType = (type: number) =>
  // Signed on some runtimes: 0xFF534D42 read as a negative int32
  LINUX_FS_TYPES.get(type < 0 ? type + 2 ** 32 : type) ?? null;

const findExistingParent = (path: string): string | null => {
  let dir = nodePath.resolve(path);
  while (!fs.existsSync(dir)) {
    const parent = nodePath.dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
  return dir;
};

export const getStorageVolume = (
  label: string,
  path: string
): StorageVolume => {
  const empty = {
    label,
    path,
    exists: false,
    measuredPath: null,
    error: null,
    totalBytes: 0,
    freeBytes: 0,
    fsType: null,
    kind: null,
  } as const satisfies StorageVolume;
  try {
    const exists = fs.existsSync(path);
    const measured = exists ? path : findExistingParent(path);
    if (measured === null) {
      return empty;
    }
    const stats = fs.statfsSync(measured);
    const fsType =
      os.platform() === "linux" ? getLinuxFsType(stats.type) : null;
    return {
      ...empty,
      exists,
      measuredPath: exists ? null : measured,
      totalBytes: stats.blocks * stats.bsize,
      freeBytes: stats.bavail * stats.bsize,
      fsType: fsType?.name ?? null,
      kind: fsType?.kind ?? null,
    };
  } catch (error) {
    return {
      ...empty,
      exists: true,
      error: error instanceof Error ? error.message : String(error),
    };
  }
};

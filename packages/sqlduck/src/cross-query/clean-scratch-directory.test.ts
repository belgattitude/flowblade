import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { cleanScratchDirectory } from "./clean-scratch-directory.ts";
import { createScratchFileName } from "./scratch-files.ts";

const key = "2cf1zq0k3m9x7v5b8n6a4s1d0";

describe("cleanScratchDirectory", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "clean-scratch-"));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const createFile = async (name: string, ageMs: number): Promise<string> => {
    const file = path.join(directory, name);
    await writeFile(file, "");
    const date = new Date(Date.now() - ageMs);
    await utimes(file, date, date);
    return file;
  };

  it("deletes the old files of a CrossQuery, with or without a key", async () => {
    const files = [
      await createFile(createScratchFileName(undefined), 120_000),
      await createFile(createScratchFileName(key), 120_000),
      // left alone by a crash during a checkpoint
      await createFile(`${createScratchFileName(key)}.wal`, 120_000),
    ];

    const { deleted, kept } = await cleanScratchDirectory(directory);

    expect(deleted).toStrictEqual(files.toSorted());
    expect(kept).toStrictEqual([]);
    await expect(readdir(directory)).resolves.toStrictEqual([]);
  });

  it("keeps the recent files", async () => {
    const recent = await createFile(createScratchFileName(key), 30_000);

    await expect(cleanScratchDirectory(directory)).resolves.toStrictEqual({
      deleted: [],
      kept: [recent],
    });
    await expect(
      cleanScratchDirectory(directory, { olderThan: "10s" })
    ).resolves.toStrictEqual({ deleted: [recent], kept: [] });
  });

  it("never deletes anything else", async () => {
    const name = createScratchFileName(key);
    const names = [
      "customers.duckdb",
      "crossquery_backup.duckdb",
      `my_${name}`,
      `${name}.bak`,
      `${name}.wal.bak`,
      name.toUpperCase(),
    ];
    for (const other of names) {
      await createFile(other, 86_400_000);
    }
    // the names of a file, for a directory and a link
    const subdirectory = createScratchFileName(undefined);
    await mkdir(path.join(directory, subdirectory));
    const link = createScratchFileName(undefined);
    await symlink(
      path.join(directory, "customers.duckdb"),
      path.join(directory, link),
      "file"
    );
    await sleep(5);

    await expect(
      cleanScratchDirectory(directory, { olderThan: 1 })
    ).resolves.toStrictEqual({ deleted: [], kept: [] });

    const remaining = await readdir(directory);

    expect(remaining.toSorted()).toStrictEqual(
      [...names, subdirectory, link].toSorted()
    );
  });

  it("has nothing to clean in a missing directory", async () => {
    await expect(
      cleanScratchDirectory(path.join(directory, "missing"))
    ).resolves.toStrictEqual({ deleted: [], kept: [] });
  });

  it("fails when the directory or the duration isn't valid", async () => {
    const file = await createFile("file", 0);

    await expect(cleanScratchDirectory(" ")).rejects.toThrow(
      "The storage directory must be a non empty string"
    );
    await expect(cleanScratchDirectory(file)).rejects.toThrow("ENOTDIR");
    await expect(
      cleanScratchDirectory(directory, { olderThan: "0s" })
    ).rejects.toThrow("Invalid olderThan '0s', must be positive");
  });
});

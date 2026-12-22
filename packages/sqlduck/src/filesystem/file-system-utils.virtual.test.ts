import fs from "node:fs";

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { FileSystemUtils as FileSystemUtilsType } from "./file-system-utils.ts";

vi.mock("node:fs", () => {
  return {
    default: {
      mkdirSync: vi.fn<() => void>(),
      existsSync: vi.fn<() => boolean>(),
      statSync: vi.fn<() => unknown>(),
      accessSync: vi.fn<() => void>(),
      constants: {
        W_OK: 2,
      },
    },
  };
});

describe("FileSystemUtils", () => {
  // Tests share the worker modules (isolate: false): another file might have
  // already loaded file-system-utils.ts with the real node:fs, load it again
  // once the mock is registered and don't leak the mocked version to the
  // next files.
  let FileSystemUtils: typeof FileSystemUtilsType;

  beforeAll(async () => {
    vi.resetModules();
    ({ FileSystemUtils } = await import("./file-system-utils.ts"));
  });

  beforeEach(() => {
    // Reset implementations too (ie: mockReturnValue), not only call history
    vi.resetAllMocks();
  });

  afterAll(() => {
    vi.doUnmock("node:fs");
    vi.resetModules();
  });

  describe("createDirectory", () => {
    it("should create a directory recursively", () => {
      const fsUtils = new FileSystemUtils();
      fsUtils.createDirectory("/some/path");

      expect(fs.mkdirSync).toHaveBeenCalledWith("/some/path", {
        recursive: true,
      });
    });

    it("should not throw if the directory already exists", () => {
      const fsUtils = new FileSystemUtils();
      const error = new Error("EEXIST") as NodeJS.ErrnoException;
      error.code = "EEXIST";
      vi.mocked(fs.mkdirSync).mockImplementationOnce(() => {
        throw error;
      });

      expect(() => fsUtils.createDirectory("/some/path")).not.toThrow();
    });

    it("should throw if another error occurs during creation", () => {
      const fsUtils = new FileSystemUtils();
      const error = new Error("ENOENT") as NodeJS.ErrnoException;
      error.code = "ENOENT";
      vi.mocked(fs.mkdirSync).mockImplementationOnce(() => {
        throw error;
      });

      expect(() => fsUtils.createDirectory("/some/path")).toThrow(error);
    });
  });

  describe("createOrEnsureWritableDirectory", () => {
    it("should return if path is undefined", () => {
      const fsUtils = new FileSystemUtils();

      expect(
        fsUtils.createAndEnsureWritableDirectory("label", undefined)
      ).toBeUndefined();
      expect(fs.existsSync).not.toHaveBeenCalled();
    });

    it("should create the directory if it does not exist", () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      vi.mocked(fs.statSync).mockReturnValue({
        isDirectory: () => true,
      } as unknown as fs.Stats);

      const fsUtils = new FileSystemUtils();
      fsUtils.createAndEnsureWritableDirectory("test-dir", "/new/path");

      expect(fs.mkdirSync).toHaveBeenCalledWith("/new/path", {
        recursive: true,
      });
    });

    it("should throw if directory creation fails", () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      const error = new Error("Permission denied");
      vi.mocked(fs.mkdirSync).mockImplementationOnce(() => {
        throw error;
      });
      const fsUtils = new FileSystemUtils();

      expect(() =>
        fsUtils.createAndEnsureWritableDirectory("test-dir", "/new/path")
      ).toThrow("Failed to create test-dir '/new/path' - Permission denied");
    });

    it("should throw if path exists but is not a directory", () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.statSync).mockReturnValue({
        isDirectory: () => false,
      } as unknown as fs.Stats);
      const fsUtils = new FileSystemUtils();

      expect(() =>
        fsUtils.createAndEnsureWritableDirectory("test-dir", "/existing/file")
      ).toThrow("test-dir '/existing/file' must be a directory");
    });

    it("should throw if directory is not writable", () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.statSync).mockReturnValue({
        isDirectory: () => true,
      } as unknown as fs.Stats);
      vi.mocked(fs.accessSync).mockImplementationOnce(() => {
        throw new Error("Not writable");
      });
      const fsUtils = new FileSystemUtils();

      expect(() =>
        fsUtils.createAndEnsureWritableDirectory("test-dir", "/readonly/dir")
      ).toThrow("test-dir '/readonly/dir' must be writable");
    });

    it("should succeed if directory exists and is writable", () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.statSync).mockReturnValue({
        isDirectory: () => true,
      } as unknown as fs.Stats);
      vi.mocked(fs.accessSync).mockReturnValue(undefined);
      const fsUtils = new FileSystemUtils();

      expect(() =>
        fsUtils.createAndEnsureWritableDirectory("test-dir", "/ok/dir")
      ).not.toThrow();
      expect(fs.accessSync).toHaveBeenCalledWith("/ok/dir", 2);
    });
  });
});

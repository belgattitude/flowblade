import { mkdir, mkdtemp } from "node:fs/promises";
import path from "node:path";

export const testTempDir = path.resolve(import.meta.dirname, "../tmp");

/** Create a directory for a test, `testTempDir` doesn't exist on a clean checkout. */
export const createTestTempDir = async (prefix: string): Promise<string> => {
  await mkdir(testTempDir, { recursive: true });
  return await mkdtemp(path.join(testTempDir, prefix));
};

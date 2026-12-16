import { DuckDBInstance } from "@duckdb/node-api";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import { beforeAll, describe, expect, it } from "vitest";

import { DuckdbInfoRepo } from "./duckdb-info.repo";

let repo: DuckdbInfoRepo;

describe("DuckdbInfoRepo.getInfo", () => {
  beforeAll(async () => {
    const instance = await DuckDBInstance.create(":memory:");
    const connection = await instance.connect();
    repo = new DuckdbInfoRepo(new DuckdbDatasource({ connection }));
  });

  it("returns the version and platform of the running DuckDB", async () => {
    const info = await repo.getInfo();

    expect(info.version).toMatch(/^v\d+\.\d+\.\d+/);
    expect(info.sourceId).not.toBe("");
    expect(info.platform).not.toBe("");
    expect(info.threads).toBeGreaterThan(0);
    expect(info.memoryLimit).toMatch(/\d.*B$/);
    expect(info.tempDirectory).not.toBe("");
    expect(info.tempFilesBytes).toBe(0);
    expect(info.tempFilesCount).toBe(0);
  });

  it("lists the loaded extensions first, then the installed ones, by name", async () => {
    const { extensions } = await repo.getInfo();
    const loaded = extensions.filter((e) => e.loaded).map((e) => e.name);
    const installed = extensions.filter((e) => !e.loaded).map((e) => e.name);

    // Statically linked in every build
    expect(loaded).toContain("core_functions");
    expect(extensions.map((e) => e.name)).toStrictEqual([
      ...loaded.toSorted(),
      ...installed.toSorted(),
    ]);
    expect(extensions[0]).toMatchObject({
      name: expect.any(String),
      version: expect.any(String),
      installMode: expect.any(String),
      description: expect.any(String),
      loaded: true,
      installPath: expect.any(String),
    });
  });

  it("gives the size of the extensions installed from a repository", async () => {
    const { extensions } = await repo.getInfo();
    const builtIn = extensions.filter(
      (e) => e.installMode === "STATICALLY_LINKED"
    );
    const installed = extensions.filter(
      (e) => e.installMode !== "STATICALLY_LINKED"
    );

    expect(builtIn.map((e) => e.sizeBytes)).toStrictEqual(
      builtIn.map(() => null)
    );
    // Null only when the file can't be read
    expect(
      installed.every((e) => e.sizeBytes === null || e.sizeBytes > 0)
    ).toBe(true);
  });
});

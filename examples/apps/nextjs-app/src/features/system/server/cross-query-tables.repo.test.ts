import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { DuckDBInstance } from "@duckdb/node-api";
import type { DuckDBConnection } from "@duckdb/node-api";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  CrossQueryTablesRepo,
  parseCrossQueryTableName,
} from "./cross-query-tables.repo";

describe("parseCrossQueryTableName", () => {
  it("reads the kind and the alias", () => {
    expect(
      parseCrossQueryTableName(
        "_cache_brands_bxx2io9ouclymgjlhq3uviklt_k3j9x0a"
      )
    ).toStrictEqual({
      alias: "brands",
      kind: "cached",
    });
    expect(
      parseCrossQueryTableName("_mat_product_categories_a1b2c3")
    ).toStrictEqual({ alias: "product_categories", kind: "temporary" });
    expect(
      parseCrossQueryTableName(
        "_cache_product_categories_bxx2io9ouclymgjlhq3uviklt_a1b2c3"
      )
    ).toStrictEqual({ alias: "product_categories", kind: "cached" });
  });

  it("ignores the other tables", () => {
    expect(parseCrossQueryTableName("brand")).toBeUndefined();
    expect(parseCrossQueryTableName("_mat_")).toBeUndefined();
    expect(parseCrossQueryTableName("my_cache_table")).toBeUndefined();
  });
});

describe("CrossQueryTablesRepo.getTables", () => {
  let conn: DuckDBConnection;
  let repo: CrossQueryTablesRepo;

  beforeAll(async () => {
    const instance = await DuckDBInstance.create(":memory:");
    conn = await instance.connect();
    repo = new CrossQueryTablesRepo(new DuckdbDatasource({ connection: conn }));
  });

  it("returns nothing when no cross query table exists", async () => {
    await conn.run("CREATE TABLE brand (id INTEGER)");

    await expect(repo.getTables()).resolves.toStrictEqual([]);
  });

  it("lists the cached and temporary tables, not the others", async () => {
    await conn.run(
      "CREATE TABLE _cache_brands_bxx2io9ouclymgjlhq3uviklt_k3j9x0a AS SELECT i::INTEGER AS id, 'x' AS name FROM range(5) t(i)"
    );
    await conn.run(
      "CREATE TABLE _mat_orders_a1b2c3 AS SELECT i::INTEGER AS id FROM range(3) t(i)"
    );

    const tables = await repo.getTables();

    expect(tables).toStrictEqual([
      {
        alias: "brands",
        columns: 2,
        database: expect.any(String),
        estimatedRows: 5,
        kind: "cached",
        name: "_cache_brands_bxx2io9ouclymgjlhq3uviklt_k3j9x0a",
        path: null,
        schema: "main",
        storage: "memory",
      },
      {
        alias: "orders",
        columns: 1,
        database: expect.any(String),
        estimatedRows: 3,
        kind: "temporary",
        name: "_mat_orders_a1b2c3",
        path: null,
        schema: "main",
        storage: "memory",
      },
    ]);
  });

  it("no longer lists a dropped table", async () => {
    await conn.run("DROP TABLE _mat_orders_a1b2c3");

    const tables = await repo.getTables();

    expect(tables.map((t) => t.name)).toStrictEqual([
      "_cache_brands_bxx2io9ouclymgjlhq3uviklt_k3j9x0a",
    ]);
  });
});

describe("CrossQueryTablesRepo storage", () => {
  let conn: DuckDBConnection;
  let repo: CrossQueryTablesRepo;
  let directory: string;

  beforeAll(async () => {
    // resolved: /var is a link to /private/var on macOS, DuckDB reports the real path
    directory = await realpath(
      await mkdtemp(path.join(os.tmpdir(), "cross-tables-"))
    );
    const instance = await DuckDBInstance.create(":memory:");
    conn = await instance.connect();
    repo = new CrossQueryTablesRepo(new DuckdbDatasource({ connection: conn }));
    await conn.run(
      `ATTACH '${path.join(directory, "scratch.duckdb")}' AS scratch`
    );
    await conn.run(
      "CREATE TABLE _cache_brands_bxx2io9ouclymgjlhq3uviklt_k3j9x0a AS SELECT 1 AS id"
    );
    await conn.run("CREATE TABLE scratch._mat_orders_a1b2c3 AS SELECT 1 AS id");
  });

  afterAll(async () => {
    await conn.run("DETACH scratch");
    await rm(directory, { recursive: true, force: true });
  });

  it("tells whether a table is in memory or in an attached file", async () => {
    const tables = await repo.getTables();

    expect(
      tables.map((t) => [t.name, t.storage, t.database, t.path === null])
    ).toStrictEqual([
      [
        "_cache_brands_bxx2io9ouclymgjlhq3uviklt_k3j9x0a",
        "memory",
        "memory",
        true,
      ],
      ["_mat_orders_a1b2c3", "disk", "scratch", false],
    ]);
    expect(tables[1]?.path).toBe(path.join(directory, "scratch.duckdb"));
  });

  it("gives the size of the files and the memory used", async () => {
    const { databases, memory } = await repo.getStorage(["memory", "scratch"]);

    expect(databases.map((d) => [d.database, d.storage])).toStrictEqual([
      ["memory", "memory"],
      ["scratch", "disk"],
    ]);
    expect(databases[1]?.path).toBe(path.join(directory, "scratch.duckdb"));
    expect(databases[1]?.walSize).toMatch(/\d/);
    expect(memory?.usage).toMatch(/\d/);
    expect(memory?.limit).toMatch(/\d/);
  });

  it("only returns the requested databases", async () => {
    const { databases } = await repo.getStorage(["scratch"]);

    expect(databases.map((d) => d.database)).toStrictEqual(["scratch"]);
  });
});

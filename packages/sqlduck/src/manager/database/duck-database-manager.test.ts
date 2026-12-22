import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";

import { sortBy } from "es-toolkit";
import { describe, expect } from "vitest";

import { createDuckTestIsolated } from "#tests/utils/duck-test.ts";
import { testTempDir } from "#tests/utils/get-test-temp-dir.ts";

import { FileSystemUtils } from "../../filesystem/file-system-utils.ts";
import { Database } from "../../objects/database.ts";
import { duckDatabaseManagerZodSchemas } from "../../validation/zod/manager/duck-database-manager-zod-schemas.ts";
import { DuckDatabaseManager } from "./duck-database-manager.ts";

const it = createDuckTestIsolated({
  max_memory: "5M",
  threads: 1,
});

/**
 * Return a path in the test temp directory (created if needed, it is git
 * ignored and doesn't exist on a fresh checkout), removing any database file
 * left over by a previous run.
 */
const getFreshDbFile = (filename: string) => {
  fs.mkdirSync(testTempDir, { recursive: true });
  const fsUtils = new FileSystemUtils();
  const dbFile = path.join(testTempDir, filename);
  fsUtils.removeFileIfExists(dbFile);
  fsUtils.removeFileIfExists(`${dbFile}.wal`);
  return dbFile;
};

describe("DuckDatabaseManagerTest", () => {
  describe("attach", () => {
    it("should attach a memory database", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);
      const database = await dbManager.attach({
        type: "memory",
        alias: "memory_db",
        options: {
          accessMode: "READ_WRITE",
          compress: true,
        },
      });

      expect(database).toBeInstanceOf(Database);
      expect(database.alias).toBe("memory_db");
    });

    it("should attach a file database", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);
      const dbFile = getFreshDbFile("duckdb_test_file.db");
      const database = await dbManager.attach({
        type: "filesystem",
        alias: "duckdb_test_file",
        path: dbFile,
        options: {
          accessMode: "READ_WRITE",
        },
      });

      expect(database).toBeInstanceOf(Database);
      expect(database.alias).toBe("duckdb_test_file");
      expect(fs.existsSync(dbFile)).toBeTruthy();

      await dbManager.detach(database.alias);
    });

    it("should attach or re-attach a file database", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);
      const dbFile = getFreshDbFile("duckdb_test_reattachable_file.db");
      const database = await dbManager.attachOrReplace({
        type: "filesystem",
        alias: "duckdb_first_attached_file",
        path: dbFile,
        options: {
          accessMode: "READ_WRITE",
        },
      });

      expect(database).toBeInstanceOf(Database);
      expect(database.alias).toBe("duckdb_first_attached_file");
      expect(fs.existsSync(dbFile)).toBeTruthy();

      // re-attach
      const database2 = await dbManager.attachOrReplace(
        {
          type: "filesystem",
          alias: "duckdb_second_attached_file",
          path: dbFile,
          options: {
            accessMode: "READ_ONLY",
          },
        },
        {
          runDetachIfAttachOrReplaceFailWithAlreadyAttached: true,
        }
      );

      expect(database2).toBeInstanceOf(Database);
      expect(database2.alias).toBe("duckdb_second_attached_file");
      expect(fs.existsSync(dbFile)).toBeTruthy();

      await dbManager.detachOrIgnore(database.alias);
      await dbManager.detach(database2.alias);
    });
  });

  describe("showDatabases", () => {
    it("should list all databases", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);
      await dbManager.attach({
        type: "memory",
        alias: "test_show_database_db",
      });
      const databases = await dbManager.showDatabases();

      expect(sortBy(databases, ["database_name"])).toStrictEqual([
        {
          database_name: "memory",
        },
        { database_name: "test_show_database_db" },
      ]);
    });
  });

  describe("isAttached", () => {
    it("should return true when attached", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);
      await dbManager.attach({ type: "memory", alias: "test_is_attached" });

      await expect(dbManager.isAttached("test_is_attached")).resolves.toBe(
        true
      );
    });

    it("should return false when not attached", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);

      await expect(dbManager.isAttached("test_is_not_attached")).resolves.toBe(
        false
      );
    });
  });

  describe("getDuckdbDatabases", () => {
    it("should return information about attached databases", async ({
      conn,
    }) => {
      const dbManager = new DuckDatabaseManager(conn);
      const databases = await dbManager.getDatabases();

      expect(databases?.[0]).toStrictEqual(
        expect.schemaMatching(duckDatabaseManagerZodSchemas.getDatabases)
      );
    });
  });

  describe("getDuckdbDatabaseByName", () => {
    it("should return information about attached databases", async ({
      conn,
    }) => {
      const dbManager = new DuckDatabaseManager(conn);
      const database = await dbManager.getDatabaseByName("memory");

      expect(database?.database_name).toBe("memory");
      expect(database).toStrictEqual(
        expect.schemaMatching(duckDatabaseManagerZodSchemas.getDatabases)
      );
    });
  });

  describe("getDuckdbDatabaseByPath", () => {
    it("should return information about attached databases", async ({
      conn,
    }) => {
      const dbManager = new DuckDatabaseManager(conn);
      const dbFile = getFreshDbFile("test-getDuckdbDatabaseByPath.db");
      await dbManager.attachIfNotExists({
        type: "filesystem",
        path: dbFile,
        alias: "getDuckdbDatabaseByPath",
        options: {
          accessMode: "READ_WRITE",
          recoveryMode: "no_wal_writes",
        },
      });
      const database = await dbManager.getDatabasesByPath(dbFile);

      expect(database?.database_name).toBe("getDuckdbDatabaseByPath");
      expect(database?.path).toStrictEqual(dbFile);
      expect(database).toStrictEqual(
        expect.schemaMatching(duckDatabaseManagerZodSchemas.getDatabases)
      );
    });
  });

  describe("checkpoint", () => {
    it("should checkpoint a database whose name needs quoting", async ({
      conn,
    }) => {
      fs.mkdirSync(testTempDir, { recursive: true });
      const dbPath = path.join(testTempDir, "checkpoint-my-data.db");
      fs.rmSync(dbPath, { force: true });
      fs.rmSync(`${dbPath}.wal`, { force: true });
      // Named after the file, like the default database of
      // DuckDBInstance.create("my-data.db")
      await conn.run(`ATTACH '${dbPath}' AS "checkpoint-my-data"`);
      await conn.run(
        `CREATE TABLE "checkpoint-my-data".t AS SELECT range AS i FROM range(1000)`
      );
      const dbManager = new DuckDatabaseManager(conn);

      await expect(dbManager.checkpoint("checkpoint-my-data")).resolves.toBe(
        true
      );
      expect(
        fs.statSync(`${dbPath}.wal`, { throwIfNoEntry: false })?.size ?? 0
      ).toBe(0);

      await conn.run(`DETACH "checkpoint-my-data"`);
    });

    it("should throw for a database that is not attached", async ({ conn }) => {
      await expect(
        new DuckDatabaseManager(conn).checkpoint("not_attached")
      ).rejects.toThrow(/Database "not_attached" not found/);
    });

    it("should not run sql injected in the name", async ({ conn }) => {
      await conn.run("CREATE TABLE injected (i INTEGER)");

      await expect(
        new DuckDatabaseManager(conn).checkpoint(
          `memory"; DROP TABLE injected; --`
        )
      ).rejects.toThrow(
        /Database "memory"; DROP TABLE injected; --" not found/
      );

      const reader = await conn.runAndReadAll(
        "SELECT count(*)::INTEGER AS count FROM duckdb_tables() WHERE table_name = 'injected'"
      );

      expect(reader.getRowObjects()).toStrictEqual([{ count: 1 }]);
    });
  });

  describe("detach", () => {
    it("should detach a valid database", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);
      await dbManager.attach({ type: "memory", alias: "db1" });
      await dbManager.attach({ type: "memory", alias: "db2" });
      await dbManager.detach("db2");
      const databases = await dbManager.showDatabases();

      expect(sortBy(databases, ["database_name"])).toStrictEqual([
        { database_name: "db1" },
        { database_name: "memory" },
      ]);
    });

    it("should throw when a database is not attached", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);

      await expect(dbManager.detach("unattached_db")).rejects.toThrow(
        /Failed to detach database with name "unattached_db"/
      );
    });
  });

  describe("detachOrIgnore", () => {
    it("should detach a valid database", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);
      await dbManager.attach({ type: "memory", alias: "db2" });
      const result = await dbManager.detachOrIgnore("db2");

      expect(result).toBe(true);

      const databases = await dbManager.showDatabases();

      expect(sortBy(databases, ["database_name"])).toStrictEqual([
        { database_name: "memory" },
      ]);
    });

    it("should not throw when a database is not attached", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);
      const result = await dbManager.detachOrIgnore("unattached_db");

      expect(result).toBe(false);
    });
  });

  describe("createDatabaseFile", () => {
    it("should create a database file", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);
      const dbFile = getFreshDbFile("test-createDatabaseFile.db");
      const fsUtils = new FileSystemUtils();

      const result = await dbManager.createDatabaseFile({
        path: dbFile,
      });
      fsUtils.removeFileIfExists(dbFile);

      expect(result).toStrictEqual({
        status: "created",
      });
    });

    // The check opens the file from another node process (DuckDB file lock)
    it.skipIf("Bun" in globalThis || "Deno" in globalThis)(
      "should release the database file once created",
      async ({ conn }) => {
        const dbManager = new DuckDatabaseManager(conn);
        const dbFile = getFreshDbFile("test-createDatabaseFile-release.db");
        await dbManager.createDatabaseFile({ path: dbFile });

        // Throws "IO Error: Could not set lock on file" if still held
        expect(() =>
          execFileSync(
            process.execPath,
            [
              "-e",
              `require("@duckdb/node-api").DuckDBInstance.create(${JSON.stringify(dbFile)}, { access_mode: "READ_WRITE" }).then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });`,
            ],
            { stdio: "pipe" }
          )
        ).not.toThrow();
      }
    );
  });

  describe("getCurrentCatalog", () => {
    it("should return the current catalog when currently in use", async ({
      conn,
    }) => {
      const dbManager = new DuckDatabaseManager(conn);
      await dbManager.attachOrReplace({
        type: "memory",
        alias: "test222",
      });
      await dbManager.use("test222");
      const currCatalog = await dbManager.getCurrentCatalog();

      expect(currCatalog).toBe("test222");
    });
  });

  describe("getCurrentDatabase", () => {
    it("should return the current database when currently in use", async ({
      conn,
    }) => {
      const dbManager = new DuckDatabaseManager(conn);
      await dbManager.attachOrReplace({
        type: "memory",
        alias: "test444",
      });
      await dbManager.use("test444");
      const currDb = await dbManager.getCurrentDatabase();

      expect(currDb).toBe("test444");
    });
  });

  describe("getCurrentSchema", () => {
    it("should return the schema", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);
      await dbManager.attachOrReplace({
        type: "memory",
        alias: "test555",
      });
      await dbManager.use("test555");
      const currSchema = await dbManager.getCurrentSchema();

      expect(currSchema).toBe("main");
    });
  });

  describe("use", () => {
    it("should return true if it succeed", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);
      await dbManager.attachOrReplace({
        type: "memory",
        alias: "test777",
      });
      const result = await dbManager.use("test777");

      expect(result).toBe(true);

      const currDb = await dbManager.getCurrentDatabase();

      expect(currDb).toBe("test777");
    });

    it("should throw on non exitant alias", async ({ conn }) => {
      const dbManager = new DuckDatabaseManager(conn);

      await expect(dbManager.use("not_existant_db_alias")).rejects.toThrow(
        'Failed to run "DuckDatabaseManager.use(not_existant_db_alias)" - Catalog Error: SET schema: No catalog + schema named "not_existant_db_alias" found'
      );
    });
  });
});

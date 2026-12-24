import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { DuckDBInstance } from "@duckdb/node-api";
import type { DuckDBConnection, DuckDBValue } from "@duckdb/node-api";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import { runOnConnection } from "@flowblade/source-duckdb/connection";
import { sql } from "@flowblade/sql-tag";
import { reset } from "@logtape/logtape";
import type { LogRecord } from "@logtape/logtape";
import { afterEach, beforeEach, describe, expect, vi } from "vitest";
import * as z from "zod";

import { configureTestLogger } from "#tests/utils/configure-test-logger.ts";
import { createDuckTest } from "#tests/utils/duck-test.ts";
import { testTempDir } from "#tests/utils/get-test-temp-dir.ts";

import { flowbladeLogtapeSqlduckConfig } from "../config/flowblade-logtape-sqlduck.config.ts";
import { DuckDatabaseManager } from "../manager/database/duck-database-manager.ts";
import { Table } from "../objects/table.ts";
import { zodCodecs } from "../utils/zod-codecs.ts";
import { DuckTableLoader } from "./duck-table-loader.ts";
import type {
  LoadProgress,
  OnLoadProgressCb,
} from "./progress/progress-collector.ts";
import { ChunkAppenderStrategy } from "./strategies/chunk-appender/chunk-appender-strategy.ts";
import type { LoadProgressOptions, LoadStrategy } from "./types.ts";

const it = createDuckTest({ threads: 1 });

const schema = z.object({ id: z.int32(), name: z.string() });

function* rows(count: number) {
  for (let id = 0; id < count; id++) {
    yield { id, name: `name-${id}` };
  }
}

describe("DuckTableLoader", () => {
  it("should load rows with the default chunk appender strategy", async ({
    conn,
  }) => {
    const result = await new DuckTableLoader({ conn }).load({
      table: new Table("test_loader_default"),
      schema,
      rows: rows(5),
      mode: "createOrReplace",
    });

    expect(result).toMatchObject({
      totalRows: 5,
      strategy: "chunkAppender",
      mode: "createOrReplace",
    });
    expect(result.createTableDDL).toContain("CREATE OR REPLACE TABLE");

    const reader = await conn.runAndReadAll(
      "SELECT count(*)::INTEGER AS count FROM test_loader_default"
    );

    expect(reader.getRowObjects()).toStrictEqual([{ count: 5 }]);
  });

  it("should hand converted chunks to a custom strategy", async ({ conn }) => {
    const received: DuckDBValue[][][] = [];
    const calls: string[] = [];
    const strategy: LoadStrategy = {
      name: "recorder",
      chunkSize: 2,
      open: async ({ columnTypes }) => {
        calls.push(`open:${columnTypes.length}`);
        return {
          appendChunk: (columns) => {
            received.push(columns);
          },
          complete: async () => {
            calls.push("complete");
          },
          abort: () => {
            calls.push("abort");
          },
        };
      },
    };
    const result = await new DuckTableLoader({ conn, strategy }).load({
      table: new Table("test_loader_custom"),
      schema,
      rows: rows(5),
      mode: "createOrReplace",
    });

    expect(result).toMatchObject({ totalRows: 5, strategy: "recorder" });
    expect(calls).toStrictEqual(["open:2", "complete"]);
    expect(received.map((columns) => columns[0])).toStrictEqual([
      [0, 1],
      [2, 3],
      [4],
    ]);
  });

  it("should abort the strategy session when appending fails", async ({
    conn,
  }) => {
    const calls: string[] = [];
    const strategy: LoadStrategy = {
      name: "failing",
      chunkSize: 2,
      open: async () => {
        return {
          appendChunk: async () => {
            throw new Error("append failure");
          },
          complete: () => {
            calls.push("complete");
          },
          abort: () => {
            calls.push("abort");
            throw new Error("abort failure");
          },
        };
      },
    };

    await expect(
      new DuckTableLoader({ conn, strategy }).load({
        table: new Table("test_loader_failing"),
        schema,
        rows: rows(5),
        mode: "createOrReplace",
      })
    ).rejects.toThrow(
      "Failed to load data into table 'test_loader_failing' - append failure"
    );
    expect(calls).toStrictEqual(["abort"]);
  });

  describe("checkpoint.onComplete", () => {
    const spyCheckpoints = (
      conn: DuckDBConnection,
      onTestFinished: (fn: () => void) => void
    ) => {
      const spy = vi.spyOn(conn, "runAndReadAll");
      onTestFinished(() => spy.mockRestore());
      return () =>
        spy.mock.calls.filter(([sql]) => sql.startsWith("CHECKPOINT")).length;
    };

    it("should checkpoint by default a database stored in a file", async ({
      conn,
      onTestFinished,
    }) => {
      await mkdir(testTempDir, { recursive: true });
      await new DuckDatabaseManager(conn).attachOrReplace({
        type: "filesystem",
        alias: "loader_file_db",
        path: path.join(testTempDir, "loader-checkpoint.db"),
        options: { accessMode: "READ_WRITE" },
      });
      const countCheckpoints = spyCheckpoints(conn, onTestFinished);
      await new DuckTableLoader({ conn }).load({
        table: new Table({ name: "test_cp", database: "loader_file_db" }),
        schema,
        rows: rows(3),
        mode: "createOrReplace",
      });

      expect(countCheckpoints()).toBe(1);
    });

    describe("when it fails", () => {
      const loadLogged = async (params: {
        conn: DuckDBConnection;
        onTestFinished: (fn: () => Promise<void>) => void;
        name: string;
        /** Before the load, once the database is attached. */
        before?: (database: string) => Promise<void>;
      }) => {
        const { conn, onTestFinished, name, before } = params;
        const records: LogRecord[] = [];
        await configureTestLogger(records);
        onTestFinished(async () => await reset());
        await mkdir(testTempDir, { recursive: true });
        await new DuckDatabaseManager(conn).attachOrReplace({
          type: "filesystem",
          alias: name,
          path: path.join(testTempDir, `${name}.db`),
          options: { accessMode: "READ_WRITE" },
        });
        await before?.(name);
        records.length = 0;
        const result = await new DuckTableLoader({ conn }).load({
          table: new Table({ name: "test_cp", database: name }),
          schema,
          rows: rows(3),
          mode: "createOrReplace",
        });
        return {
          result,
          logs: records.filter(({ level }) => level !== "info"),
        };
      };

      it("should not warn when another connection is writing", async ({
        conn,
        onTestFinished,
      }) => {
        const writer = await conn.instance.connect();
        onTestFinished(() => writer.closeSync());
        const { result, logs } = await loadLogged({
          conn,
          onTestFinished,
          name: "loader_refused_db",
          before: async (database) => {
            await writer.run("BEGIN");
            await writer.run(
              `CREATE OR REPLACE TABLE ${database}.other AS SELECT 1 AS id`
            );
          },
        });
        await writer.run("ROLLBACK");

        expect(result.totalRows).toBe(3);
        expect(logs.map(({ level }) => level)).not.toContain("error");
        expect(logs.map(({ level }) => level)).not.toContain("warning");
        expect(logs.map(({ rawMessage }) => rawMessage)).toContainEqual(
          expect.stringContaining("another connection is writing")
        );
      });

      it("should warn for another reason", async ({ conn, onTestFinished }) => {
        const runAndReadAll = conn.runAndReadAll.bind(conn);
        const spy = vi
          .spyOn(conn, "runAndReadAll")
          .mockImplementation(async (...args) => {
            if (args[0].startsWith("CHECKPOINT")) {
              throw new Error("disk full");
            }
            return await runAndReadAll(...args);
          });
        onTestFinished(() => spy.mockRestore());
        const { result, logs } = await loadLogged({
          conn,
          onTestFinished,
          name: "loader_failed_db",
        });

        expect(result.totalRows).toBe(3);
        expect(
          logs.map(({ level }) => level).filter((level) => level !== "debug")
        ).toStrictEqual(["error", "warning"]);
      });
    });

    it("should not checkpoint by default an in-memory database, whatever its name", async ({
      conn,
      onTestFinished,
    }) => {
      await new DuckDatabaseManager(conn).attachIfNotExists({
        type: "memory",
        alias: "loader_mem_db",
      });
      const countCheckpoints = spyCheckpoints(conn, onTestFinished);
      for (const table of [
        new Table({ name: "test_no_cp", database: "loader_mem_db" }),
        // the current database of the test instance is in memory
        new Table("test_no_cp"),
      ]) {
        await new DuckTableLoader({ conn }).load({
          table,
          schema,
          rows: rows(3),
          mode: "createOrReplace",
        });
      }

      expect(countCheckpoints()).toBe(0);
    });

    it("should checkpoint by default a table without database in a file-backed instance", async ({
      onTestFinished,
    }) => {
      await mkdir(testTempDir, { recursive: true });
      const dbPath = path.join(testTempDir, "loader-checkpoint-main.db");
      await rm(dbPath, { force: true });
      const instance = await DuckDBInstance.create(dbPath);
      const fileConn = await instance.connect();
      onTestFinished(() => {
        fileConn.closeSync();
        instance.closeSync();
      });
      const countCheckpoints = spyCheckpoints(fileConn, onTestFinished);
      await new DuckTableLoader({ conn: fileConn }).load({
        table: new Table("test_cp_main"),
        schema,
        rows: rows(3),
      });

      expect(countCheckpoints()).toBe(1);
    });

    it("should checkpoint an in-memory database when explicitly enabled", async ({
      conn,
      onTestFinished,
    }) => {
      const countCheckpoints = spyCheckpoints(conn, onTestFinished);
      await new DuckTableLoader({ conn }).load({
        table: new Table("test_cp_forced"),
        schema,
        rows: rows(1),
        mode: "createOrReplace",
        checkpoint: { onComplete: true },
      });

      expect(countCheckpoints()).toBe(1);
    });

    describe("defaultCheckpoint", () => {
      const load = async (
        conn: DuckDBConnection,
        loaderCheckpoint: ConstructorParameters<
          typeof DuckTableLoader
        >[0]["defaultCheckpoint"],
        checkpoint?: { onComplete?: boolean }
      ) => {
        await new DuckTableLoader({
          conn,
          ...(loaderCheckpoint === undefined
            ? {}
            : { defaultCheckpoint: loaderCheckpoint }),
        }).load({
          table: new Table("test_default_cp"),
          schema,
          rows: rows(2),
          mode: "createOrReplace",
          ...(checkpoint === undefined ? {} : { checkpoint }),
        });
      };

      it("should checkpoint an in-memory database when the loader asks for it", async ({
        conn,
        onTestFinished,
      }) => {
        const countCheckpoints = spyCheckpoints(conn, onTestFinished);
        await load(conn, { onComplete: true });

        expect(countCheckpoints()).toBe(1);
      });

      it("should let a load replace the default", async ({
        conn,
        onTestFinished,
      }) => {
        const countCheckpoints = spyCheckpoints(conn, onTestFinished);
        await load(conn, { onComplete: true }, { onComplete: false });

        expect(countCheckpoints()).toBe(0);
      });

      it("should not checkpoint an in-memory database by default", async ({
        conn,
        onTestFinished,
      }) => {
        const countCheckpoints = spyCheckpoints(conn, onTestFinished);
        await load(conn, {});

        expect(countCheckpoints()).toBe(0);
      });

      it("should keep the checkpoint of a file database when the default sets another option", async ({
        conn,
        onTestFinished,
      }) => {
        await mkdir(testTempDir, { recursive: true });
        await new DuckDatabaseManager(conn).attachOrReplace({
          type: "filesystem",
          alias: "loader_default_cp_db",
          path: path.join(testTempDir, "loader-default-cp.db"),
          options: { accessMode: "READ_WRITE" },
        });
        const countCheckpoints = spyCheckpoints(conn, onTestFinished);
        await new DuckTableLoader({
          conn,
          defaultCheckpoint: { everyRows: 1_000_000 },
        }).load({
          table: new Table({
            name: "test_default_cp",
            database: "loader_default_cp_db",
          }),
          schema,
          rows: rows(2),
          mode: "createOrReplace",
        });

        expect(countCheckpoints()).toBe(1);
      });

      it("should reject an invalid default", ({ conn }) => {
        expect(
          () =>
            new DuckTableLoader({ conn, defaultCheckpoint: { everyRows: 0 } })
        ).toThrow("defaultCheckpoint.everyRows");
      });

      it("should compress the in-memory table", async ({ conn }) => {
        const tableMemory = async () => {
          const reader = await conn.runAndReadAll(
            "SELECT coalesce(sum(memory_usage_bytes), 0)::DOUBLE AS bytes FROM duckdb_memory() WHERE tag = 'IN_MEMORY_TABLE'"
          );
          return Number(reader.getRowObjects()[0]?.bytes);
        };
        const loadMany = async (name: string, onComplete: boolean) => {
          await new DuckTableLoader({
            conn,
            defaultCheckpoint: { onComplete },
          }).load({
            table: new Table(name),
            schema: z.object({ id: z.int32(), grp: z.int32() }),
            rows: (function* repetitive() {
              for (let id = 0; id < 300_000; id++) {
                yield { id, grp: id % 10 };
              }
            })(),
            mode: "createOrReplace",
          });
        };

        await loadMany("test_cp_plain", false);
        const plain = await tableMemory();
        await conn.run("DROP TABLE test_cp_plain");
        await loadMany("test_cp_compressed", true);
        const compressed = await tableMemory();

        expect(compressed).toBeLessThan(plain / 2);
      });
    });

    it("should find the database case-insensitively", async ({ conn }) => {
      await conn.run("ATTACH IF NOT EXISTS ':memory:' AS LoaderMixedCase");
      const result = await new DuckTableLoader({ conn }).load({
        table: new Table({ name: "t", database: "loadermixedcase" }),
        schema,
        rows: rows(2),
        mode: "createOrReplace",
      });

      expect(result.totalRows).toBe(2);
    });

    it("should reject a database that is not attached", async ({ conn }) => {
      await expect(
        new DuckTableLoader({ conn }).load({
          table: new Table({ name: "t", database: "not_attached" }),
          schema,
          rows: rows(1),
        })
      ).rejects.toThrow(
        "Database 'not_attached' of table 'not_attached.t' is not attached."
      );
    });
  });
});

describe("DuckTableLoader options", () => {
  it("should accept an array of rows", async ({ conn }) => {
    const result = await new DuckTableLoader({ conn }).load({
      table: new Table("test_loader_array"),
      schema,
      rows: [...rows(3)],
      mode: "createOrReplace",
    });

    expect(result.totalRows).toBe(3);
  });

  it("should accept the input type of a codec", async ({ conn }) => {
    const codecSchema = z.object({ big: zodCodecs.bigintToString });
    await new DuckTableLoader({ conn }).load({
      table: new Table("test_loader_codec"),
      schema: codecSchema,
      rows: [{ big: 9_223_372_036_854_775_807n }, { big: "-1" }],
      mode: "createOrReplace",
    });
    const reader = await conn.runAndReadAll(
      "SELECT big::VARCHAR AS big FROM test_loader_codec ORDER BY big"
    );

    expect(reader.getRowObjects()).toStrictEqual([
      { big: "-1" },
      { big: "9223372036854775807" },
    ]);
  });

  describe("progress", () => {
    const loadWithProgress = (
      conn: DuckDBConnection,
      progress: Omit<LoadProgressOptions, "onProgress">,
      count = 10
    ) => {
      const onProgress = vi.fn<OnLoadProgressCb>();
      return new DuckTableLoader({
        conn,
        strategy: new ChunkAppenderStrategy({ chunkSize: 3 }),
      })
        .load({
          table: new Table("test_loader_progress"),
          schema,
          rows: rows(count),
          mode: "createOrReplace",
          progress: { ...progress, onProgress } as LoadProgressOptions,
        })
        .then(() => onProgress.mock.calls.map(([p]) => p.totalRows));
    };

    it("should report every 1000ms by default", async ({ conn }) => {
      // A fast load ends before 1000ms: only the total is reported
      await expect(loadWithProgress(conn, {})).resolves.toStrictEqual([10]);
    });

    it("should report when everyRows is crossed, and the total at the end", async ({
      conn,
    }) => {
      // chunks end at 3, 6, 9, 10: 5 is crossed at 6, 10 at 10
      await expect(
        loadWithProgress(conn, { everyRows: 5 })
      ).resolves.toStrictEqual([6, 10]);
      // 4 is crossed at 6, the total (9) is reported at the end
      await expect(
        loadWithProgress(conn, { everyRows: 4 }, 9)
      ).resolves.toStrictEqual([6, 9]);
    });

    it("should report once intervalMs elapsed, and the total at the end", async ({
      conn,
    }) => {
      await expect(
        loadWithProgress(conn, { intervalMs: 60_000 })
      ).resolves.toStrictEqual([10]);
      await expect(
        loadWithProgress(conn, { intervalMs: 0 })
      ).resolves.toStrictEqual([3, 6, 9, 10]);
    });

    it("should always report a finite rowsPerSecond", async ({ conn }) => {
      const onProgress = vi.fn<OnLoadProgressCb>();
      await new DuckTableLoader({ conn }).load({
        table: new Table("test_loader_rps"),
        schema,
        rows: rows(1),
        mode: "createOrReplace",
        progress: { onProgress },
      });
      const [[progress]] = onProgress.mock.calls as [[LoadProgress]];

      expect(Number.isFinite(progress.rowsPerSecond)).toBe(true);
      expect(progress.totalRows).toBe(1);
    });
  });

  describe("progress timer", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    /**
     * Spy on the timers armed with `delayMs`. The progress timer is unref'd,
     * so it can't be tracked with process.getActiveResourcesInfo().
     */
    const spyProgressTimers = (delayMs: number) => {
      const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
      const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");
      return {
        armed: (): unknown[] =>
          setTimeoutSpy.mock.calls.flatMap(([, ms], i): unknown[] =>
            ms === delayMs ? [setTimeoutSpy.mock.results[i]?.value] : []
          ),
        cleared: (): unknown[] =>
          clearTimeoutSpy.mock.calls.map(([handle]): unknown => handle),
      };
    };

    const expectAllCleared = (timers: ReturnType<typeof spyProgressTimers>) => {
      const armed = timers.armed();

      expect(armed.length).toBeGreaterThan(0);

      const cleared = new Set(timers.cleared());
      for (const handle of armed) {
        expect(cleared.has(handle)).toBe(true);
      }
    };

    async function* slowRows(count: number, delayMs: number) {
      for (let id = 0; id < count; id++) {
        await sleep(delayMs);
        yield { id, name: `name-${id}` };
      }
    }

    it("should report while a chunk is filling with a slow source", async ({
      conn,
    }) => {
      const reported: number[] = [];
      const result = await new DuckTableLoader({ conn }).load({
        table: new Table("test_loader_slow"),
        schema,
        // 30 rows in ~300ms, far below the 2048 rows of a chunk
        rows: slowRows(30, 10),
        mode: "createOrReplace",
        progress: {
          intervalMs: 50,
          onProgress: ({ totalRows }) => {
            reported.push(totalRows);
          },
        },
      });

      expect(result.totalRows).toBe(30);
      // Reported during the load, not only the final total
      expect(reported.length).toBeGreaterThanOrEqual(3);
      expect(reported.at(-1)).toBe(30);
      expect(reported).toStrictEqual(reported.toSorted((a, b) => a - b));

      // Rows reported were loaded: the chunks were yielded early
      const reader = await conn.runAndReadAll(
        "SELECT count(*)::INTEGER AS count FROM test_loader_slow"
      );

      expect(reader.getRowObjects()).toStrictEqual([{ count: 30 }]);
    });

    it("should keep full chunks when onProgress is slower than intervalMs", async ({
      conn,
    }) => {
      const reported: number[] = [];
      async function* rowsWithPauses() {
        for (let id = 0; id < 400; id++) {
          if (id % 10 === 0) {
            await sleep(1);
          }
          yield { id, name: `name-${id}` };
        }
      }
      await new DuckTableLoader({ conn }).load({
        table: new Table("test_loader_slow_progress"),
        schema,
        rows: rowsWithPauses(),
        mode: "createOrReplace",
        progress: {
          intervalMs: 10,
          onProgress: async ({ totalRows }) => {
            reported.push(totalRows);
            // 3x the interval
            await sleep(30);
          },
        },
      });

      // A timer armed before the callback would fire during it, then make
      // each following chunk a single row (~400 calls)
      expect(reported.length).toBeLessThan(40);
      expect(reported.at(-1)).toBe(400);
    });

    it("should not leave a timer after a load", async ({ conn }) => {
      const timers = spyProgressTimers(60_000);
      await new DuckTableLoader({ conn }).load({
        table: new Table("test_loader_timer_ok"),
        schema,
        rows: rows(10),
        mode: "createOrReplace",
        progress: { intervalMs: 60_000, onProgress: () => {} },
      });
      expectAllCleared(timers);
    });

    it("should not leave a timer after a failing or aborted load", async ({
      conn,
    }) => {
      const timers = spyProgressTimers(60_000);

      await expect(
        new DuckTableLoader({ conn }).load({
          table: new Table("test_loader_timer_ko"),
          schema,
          rows: rows(10),
          mode: "createOrReplace",
          progress: {
            intervalMs: 0,
            onProgress: () => {
              throw new Error("progress failure");
            },
          },
        })
      ).rejects.toThrow("progress failure");
      // intervalMs 0 reports every chunk, without a timer
      expect(timers.armed()).toStrictEqual([]);

      const controller = new AbortController();

      await expect(
        new DuckTableLoader({ conn }).load({
          table: new Table("test_loader_timer_abort"),
          schema,
          rows: (function* abortingRows() {
            yield { id: 1, name: "a" };
            controller.abort();
            yield { id: 2, name: "b" };
          })(),
          mode: "createOrReplace",
          progress: { intervalMs: 60_000, onProgress: () => {} },
          signal: controller.signal,
        })
      ).rejects.toThrow(/abort/i);

      expectAllCleared(timers);
    });
  });

  it("should not fail a committed load when the final onProgress fails", async ({
    conn,
  }) => {
    const result = await new DuckTableLoader({ conn }).load({
      table: new Table("test_loader_final_progress"),
      schema,
      rows: rows(3),
      mode: "createOrReplace",
      progress: {
        intervalMs: 60_000,
        onProgress: () => {
          throw new Error("progress failure");
        },
      },
    });

    expect(result.totalRows).toBe(3);

    const reader = await conn.runAndReadAll(
      "SELECT count(*)::INTEGER AS count FROM test_loader_final_progress"
    );

    expect(reader.getRowObjects()).toStrictEqual([{ count: 3 }]);
  });

  it("rejects with the abort reason while the table is created", async ({
    conn,
  }) => {
    const controller = new AbortController();
    const running = new AbortController();
    const ended = Promise.withResolvers<undefined>();
    const runAndReadAll = conn.runAndReadAll.bind(conn);
    // another caller, not the load
    const outside = AsyncLocalStorage.snapshot();
    // Sent while the load reads the database: served before the creation
    const spy = vi
      .spyOn(conn, "runAndReadAll")
      .mockImplementationOnce(async (...args) => {
        const long = outside(() =>
          runOnConnection(conn, running.signal, () =>
            conn.run("SELECT count(*) FROM range(100000000000)")
          )
        );
        long.catch(() => ended.resolve(undefined));
        return await runAndReadAll(...args);
      });
    const load = new DuckTableLoader({ conn }).load({
      table: new Table("load_creating"),
      schema: z.object({ id: z.int32() }),
      rows: [{ id: 1 }],
      signal: controller.signal,
    });
    const settled = Promise.allSettled([load]);
    await vi.waitFor(() => {
      expect(spy).toHaveBeenCalledOnce();
    });
    await sleep(50);
    const reason = new Error("client left");
    controller.abort(reason);

    await expect(settled).resolves.toStrictEqual([
      { status: "rejected", reason },
    ]);

    running.abort();
    await ended.promise;
    spy.mockRestore();
  });

  it("doesn't wait for a running query once aborted, nor interrupt it", async ({
    conn,
  }) => {
    const running = new AbortController();
    const long = new DuckdbDatasource({ connection: conn }).query(
      sql`SELECT count(*) FROM range(100000000000)`,
      { signal: running.signal }
    );
    const load = new DuckTableLoader({ conn }).load({
      table: new Table("load_waiting"),
      schema: z.object({ id: z.int32() }),
      rows: [{ id: 1 }],
      signal: AbortSignal.timeout(50),
    });

    await expect(load).rejects.toMatchObject({ name: "TimeoutError" });
    await expect(Promise.race([long, sleep(30, "running")])).resolves.toBe(
      "running"
    );

    running.abort(new Error("end of the test"));
    const { error } = await long;

    expect(error?.code).toBe("ABORTED");
  });

  describe("aborted while another query runs on the connection", () => {
    /** Calls `onClose` when the appender of a load is closed. */
    const watchAppender = (conn: DuckDBConnection, onClose: () => void) => {
      const createAppender = conn.createAppender.bind(conn);
      vi.spyOn(conn, "createAppender").mockImplementationOnce(
        async (...args) => {
          const appender = await createAppender(...args);
          const closeSync = appender.closeSync.bind(appender);
          appender.closeSync = () => {
            closeSync();
            onClose();
          };
          return appender;
        }
      );
    };
    const schema = z.object({ id: z.int32() });
    const longQuery = sql`SELECT count(*) FROM range(100000000000)`;

    it("doesn't wait for it to close the appender", async ({ conn }) => {
      const ds = new DuckdbDatasource({ connection: conn });
      const running = new AbortController();
      const events: string[] = [];
      let long: Promise<unknown> | undefined;
      watchAppender(conn, () => {
        events.push("appender closed");
      });
      const load = new DuckTableLoader({ conn }).load({
        table: new Table("load_closing"),
        schema,
        rows: (async function* rows() {
          yield { id: 1 };
          long = ds.query(longQuery, { signal: running.signal });
          await sleep(100);
          yield { id: 2 };
        })(),
        signal: AbortSignal.timeout(50),
      });

      await expect(load).rejects.toMatchObject({ name: "TimeoutError" });
      expect(events).toStrictEqual([]);

      const next = (async () => {
        await ds.queryOrThrow(sql`SELECT 1`);
        events.push("next query");
      })();
      running.abort(new Error("end of the test"));
      await Promise.all([long, next]);

      expect(events).toStrictEqual(["appender closed", "next query"]);
    });

    it("doesn't wait for it to checkpoint", async ({ conn }) => {
      const ds = new DuckdbDatasource({ connection: conn });
      const running = new AbortController();
      let long: Promise<unknown> | undefined;
      watchAppender(conn, () => {
        long = ds.query(longQuery, { signal: running.signal });
      });
      const load = new DuckTableLoader({ conn }).load({
        table: new Table("load_checkpoint"),
        schema,
        rows: [{ id: 1 }],
        checkpoint: { onComplete: true },
        signal: AbortSignal.timeout(100),
      });

      // the rows are loaded
      await expect(
        Promise.race([load, sleep(2000, "waiting")])
      ).resolves.toMatchObject({ totalRows: 1 });

      running.abort(new Error("end of the test"));
      await long;
      await load;
    });
  });

  describe("checkpoint.everyRows", () => {
    it("should checkpoint each time everyRows is crossed", async ({
      conn,
      onTestFinished,
    }) => {
      await new DuckDatabaseManager(conn).attachIfNotExists({
        type: "memory",
        alias: "loader_db_every",
      });
      const spy = vi.spyOn(conn, "runAndReadAll");
      onTestFinished(() => spy.mockRestore());
      await new DuckTableLoader({
        conn,
        strategy: new ChunkAppenderStrategy({ chunkSize: 3 }),
      }).load({
        table: new Table({
          name: "test_cp_every",
          database: "loader_db_every",
        }),
        schema,
        rows: rows(10),
        mode: "createOrReplace",
        // crossed at 6 and 9 (chunks end at 3, 6, 9, 10)
        checkpoint: { everyRows: 4, onComplete: false },
      });

      expect(
        spy.mock.calls.filter(([sql]) => sql.startsWith("CHECKPOINT"))
      ).toHaveLength(2);
    });
  });

  describe("modes", () => {
    it("should append into an existing table", async ({ conn }) => {
      const loader = new DuckTableLoader({ conn });
      const table = new Table("test_loader_append");
      await loader.load({
        table,
        schema,
        rows: rows(2),
        mode: "createOrReplace",
      });
      const result = await loader.load({
        table,
        schema,
        rows: rows(3),
        mode: "append",
      });

      expect(result).toMatchObject({ totalRows: 3, createTableDDL: undefined });

      const reader = await conn.runAndReadAll(
        "SELECT count(*)::INTEGER AS count FROM test_loader_append"
      );

      expect(reader.getRowObjects()).toStrictEqual([{ count: 5 }]);
    });

    it("should reject 'append' when the table does not exist", async ({
      conn,
    }) => {
      await expect(
        new DuckTableLoader({ conn }).load({
          table: new Table("test_loader_missing"),
          schema,
          rows: rows(1),
          mode: "append",
        })
      ).rejects.toThrow(
        "Table 'test_loader_missing' does not exist, use mode 'create' or 'createIfNotExists' to create it."
      );
    });

    describe.each(["append", "createIfNotExists"] as const)("%s", (mode) => {
      it("should reject existing columns that differ from the schema", async ({
        conn,
      }) => {
        await conn.run(
          "CREATE OR REPLACE TABLE test_loader_mismatch (name VARCHAR, id INTEGER)"
        );

        await expect(
          new DuckTableLoader({ conn }).load({
            table: new Table("test_loader_mismatch"),
            schema,
            rows: rows(1),
            mode,
          })
        ).rejects.toThrow(
          "Columns of the existing table 'test_loader_mismatch' (name, id) don't match the schema columns (id, name), names and order must be identical."
        );
      });
    });
  });

  describe("validation", () => {
    it.each([
      [{ checkpoint: { everyRows: 0 } }, "checkpoint.everyRows"],
      [
        { progress: { everyRows: Number.NaN, onProgress: () => {} } },
        "progress.everyRows",
      ],
      [
        { progress: { everyRows: 1.5, onProgress: () => {} } },
        "progress.everyRows",
      ],
    ] as const)("should reject %o", async (options, name) => {
      await expect(
        new DuckTableLoader({ conn: undefined as never }).load({
          table: new Table({ name: "t", database: "db" }),
          schema,
          rows: rows(1),
          ...options,
        })
      ).rejects.toThrow(`${name} must be a positive integer`);
    });

    it("should reject an invalid strategy chunkSize before creating the table", async ({
      conn,
    }) => {
      const strategy: LoadStrategy = {
        name: "invalid",
        chunkSize: 0,
        open: () => Promise.reject(new Error("never opened")),
      };

      await expect(
        new DuckTableLoader({ conn, strategy }).load({
          table: new Table("test_loader_bad_strategy"),
          schema,
          rows: rows(1),
        })
      ).rejects.toThrow("strategy.chunkSize must be a positive integer, got 0");

      const reader = await conn.runAndReadAll(
        "SELECT count(*)::INTEGER AS count FROM duckdb_tables() WHERE table_name = 'test_loader_bad_strategy'"
      );

      expect(reader.getRowObjects()).toStrictEqual([{ count: 0 }]);
    });
  });
});

describe("ChunkAppenderStrategy", () => {
  it.each([0, 2049, 1.5])("should reject chunkSize %s", (chunkSize) => {
    expect(() => new ChunkAppenderStrategy({ chunkSize })).toThrow(
      `chunkSize must be an integer between 1 and 2048, got ${chunkSize}`
    );
  });

  it.each([0, Number.NaN, 1.5])(
    "should reject flushEveryRows %s",
    (flushEveryRows) => {
      expect(() => new ChunkAppenderStrategy({ flushEveryRows })).toThrow(
        `flushEveryRows must be a positive integer, got ${flushEveryRows}`
      );
    }
  );
});

describe("DuckTableLoader logging", () => {
  let logBuffer: LogRecord[] = [];

  beforeEach(async () => {
    await configureTestLogger(logBuffer);
  });

  afterEach(async () => {
    await reset();
    logBuffer = [];
  });

  const attachTable = async (conn: DuckDBConnection) => {
    const database = await new DuckDatabaseManager(conn).attachIfNotExists({
      type: "memory",
      alias: "sql_duck_test",
    });
    return new Table({ name: "test_logging", database: database.alias });
  };

  it("should log success", async ({ conn }) => {
    const table = await attachTable(conn);
    await new DuckTableLoader({ conn }).load({
      table,
      schema: z.object({ id: z.string() }),
      rows: [{ id: "test" }, { id: "test2" }],
      mode: "createOrReplace",
    });

    expect(logBuffer.at(-1)).toMatchObject({
      category: flowbladeLogtapeSqlduckConfig.categories,
      rawMessage: "Loaded {totalRows} rows into table '{table}' in {timeMs}ms",
      level: "info",
      properties: {
        table: "sql_duck_test.test_logging",
        timeMs: expect.any(Number),
        totalRows: 2,
      },
    });
  });

  it("should log error", async ({ conn }) => {
    const table = await attachTable(conn);
    // on nodejs: Cannot convert 1 to a BigInt
    // on bun: Invalid argument type in ToBigInt ope…
    const regexpError =
      /failed to load data into table (.*)test_logging(.*)bigint/i;

    await expect(
      new DuckTableLoader({ conn }).load({
        table,
        schema: z.strictObject({ id: z.number() }),
        rows: [{ id: "not a number" as unknown as number }],
        mode: "createOrReplace",
      })
    ).rejects.toThrow(regexpError);

    expect(logBuffer.at(-1)).toMatchObject({
      category: flowbladeLogtapeSqlduckConfig.categories,
      rawMessage:
        "Failed to load data into table '{table}' after {totalRows} rows - {errorMessage}",
      level: "error",
      properties: {
        table: "sql_duck_test.test_logging",
        errorMessage: expect.stringMatching(/bigint/i),
      },
    });
  });
});

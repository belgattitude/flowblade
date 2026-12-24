import { setTimeout as sleep } from "node:timers/promises";

import type { DuckDBConnection } from "@duckdb/node-api";
import type { DatasourceInterface } from "@flowblade/core";
import { DuckdbDatasource, sql } from "@flowblade/source-duckdb";
import {
  DuckdbConnectionManager,
  type DuckdbConnectionManagerParams,
} from "@flowblade/source-duckdb/connection-manager";
import type { Logger } from "@logtape/logtape";
import type { Kysely } from "kysely";
import { describe, expect, vi } from "vitest";
import * as z from "zod";

import { openDuckdbTestMemoryDb } from "#tests/utils/create-duckdb-test-memory-db.ts";
import { createDummyKyselyDb } from "#tests/utils/create-dummy-kysely-db.ts";
import { createDuckTestIsolated } from "#tests/utils/duck-test.ts";

import { CrossQuery } from "../../cross-query/cross-query.ts";
import { kyselySource } from "../../cross-query/kysely-source.ts";
import { QueryExporter } from "../../export/query-exporter.ts";
import { DuckTableLoader } from "../../loader/duck-table-loader.ts";
import { Table } from "../../objects/table.ts";
import { DuckSettingsManager } from "./duck-settings-manager.ts";

const it = createDuckTestIsolated({
  max_memory: "5M",
  threads: 1,
});

describe("DuckSettingsManagerTest", () => {
  describe("getCurrentSettings", () => {
    it("should return the requested settings", async ({ conn }) => {
      const settingsManager = new DuckSettingsManager(conn);
      const currentSettings = await settingsManager.getCurrentSettings([
        "threads",
        "temp_directory",
      ]);

      expect(currentSettings).toStrictEqual({
        threads: "1",
        temp_directory: expect.stringMatching(/.+/),
      });
    });

    it("should not run sql injected in a setting name", async ({ conn }) => {
      const settingsManager = new DuckSettingsManager(conn);

      // Escaped: read as an (unknown) setting name, not as sql
      await expect(
        settingsManager.getCurrentSettings(["threads') as x; SELECT ('1"])
      ).rejects.toThrow(/unrecognized configuration parameter/i);
    });
  });

  describe("withSessionSettings", () => {
    const get = async (conn: DuckDBConnection, name: string) => {
      const reader = await conn.runAndReadAll(
        `SELECT current_setting('${name}')::VARCHAR AS value`
      );
      return reader.getRowObjects()[0]?.value;
    };

    // Two connections of the same instance
    const openTwoConnections = async (
      onTestFinished: (fn: () => void) => void
    ) => {
      const db = await openDuckdbTestMemoryDb({ threads: 1 });
      const other = await db.instance.connect();
      onTestFinished(() => {
        other.closeSync();
        db.close();
      });
      return { conn: db.conn, other };
    };

    it("should apply the settings to the connection only, then restore them", async ({
      onTestFinished,
    }) => {
      const { conn, other } = await openTwoConnections(onTestFinished);
      const result = await new DuckSettingsManager(conn).withSessionSettings(
        {
          preserve_insertion_order: false,
          enable_optimistic_write: false,
          write_buffer_row_group_count: 7,
        },
        async () => {
          await expect(get(conn, "preserve_insertion_order")).resolves.toBe(
            "false"
          );
          await expect(get(conn, "enable_optimistic_write")).resolves.toBe(
            "false"
          );
          await expect(get(conn, "write_buffer_row_group_count")).resolves.toBe(
            "7"
          );
          // Other connections are not affected
          await expect(get(other, "preserve_insertion_order")).resolves.toBe(
            "true"
          );
          await expect(
            get(other, "write_buffer_row_group_count")
          ).resolves.toBe("5");

          return "result";
        }
      );

      expect(result).toBe("result");
      await expect(get(conn, "preserve_insertion_order")).resolves.toBe("true");
      await expect(get(conn, "enable_optimistic_write")).resolves.toBe("true");
      await expect(get(conn, "write_buffer_row_group_count")).resolves.toBe(
        "5"
      );
    });

    it("should restore the settings when fn throws", async ({
      onTestFinished,
    }) => {
      const { conn } = await openTwoConnections(onTestFinished);

      await expect(
        new DuckSettingsManager(conn).withSessionSettings(
          { preserve_insertion_order: false },
          () => {
            throw new Error("fn failure");
          }
        )
      ).rejects.toThrow("fn failure");
      await expect(get(conn, "preserve_insertion_order")).resolves.toBe("true");
    });

    it("should reject a global setting before running fn, and reset the applied ones", async ({
      onTestFinished,
    }) => {
      const { conn } = await openTwoConnections(onTestFinished);
      let called = false;

      await expect(
        new DuckSettingsManager(conn).withSessionSettings(
          {
            preserve_insertion_order: false,
            // @ts-expect-error global setting
            threads: 2,
          },
          () => {
            called = true;
          }
        )
      ).rejects.toThrow(/^Failed to set session setting 'threads' - /);
      expect(called).toBe(false);
      await expect(get(conn, "preserve_insertion_order")).resolves.toBe("true");
      await expect(get(conn, "threads")).resolves.toBe("1");
    });

    it("should restore the enclosing values of nested calls", async ({
      onTestFinished,
    }) => {
      const { conn } = await openTwoConnections(onTestFinished);
      const manager = new DuckSettingsManager(conn);
      await manager.withSessionSettings(
        { write_buffer_row_group_count: 7 },
        async () => {
          await manager.withSessionSettings(
            {
              write_buffer_row_group_count: 9,
              preserve_insertion_order: false,
            },
            async () => {
              await expect(
                get(conn, "write_buffer_row_group_count")
              ).resolves.toBe("9");
            }
          );

          await expect(get(conn, "write_buffer_row_group_count")).resolves.toBe(
            "7"
          );
          await expect(get(conn, "preserve_insertion_order")).resolves.toBe(
            "true"
          );
        }
      );

      await expect(get(conn, "write_buffer_row_group_count")).resolves.toBe(
        "5"
      );
    });

    it("should reject concurrent calls on the same connection", async ({
      onTestFinished,
    }) => {
      const { conn, other } = await openTwoConnections(onTestFinished);
      const manager = new DuckSettingsManager(conn);
      const { promise: blocked, resolve: release } =
        Promise.withResolvers<undefined>();
      const first = manager.withSessionSettings(
        { preserve_insertion_order: false },
        () => blocked
      );

      await expect(
        manager.withSessionSettings({ enable_optimistic_write: false }, () => 1)
      ).rejects.toThrow(/already running on this connection/);
      // Another connection is fine
      await expect(
        new DuckSettingsManager(other).withSessionSettings(
          { enable_optimistic_write: false },
          () => 1
        )
      ).resolves.toBe(1);

      release(undefined);
      await first;

      // Sequential calls are fine once the first one is done
      await expect(
        manager.withSessionSettings({ enable_optimistic_write: false }, () => 2)
      ).resolves.toBe(2);
      await expect(get(conn, "preserve_insertion_order")).resolves.toBe("true");
    });

    it("should not block the connection when a nested call outlives its enclosing call", async ({
      onTestFinished,
    }) => {
      const { conn } = await openTwoConnections(onTestFinished);
      const manager = new DuckSettingsManager(conn);
      const { promise: blocked, resolve: release } =
        Promise.withResolvers<undefined>();
      let nested: Promise<undefined> | undefined;
      await manager.withSessionSettings(
        { preserve_insertion_order: false },
        () => {
          // Not awaited: finishes after the enclosing call
          nested = manager.withSessionSettings(
            { enable_optimistic_write: false },
            () => blocked
          );
        }
      );
      release(undefined);
      await nested;

      await expect(
        manager.withSessionSettings({ enable_optimistic_write: false }, () => 1)
      ).resolves.toBe(1);
    });

    it("should keep no value of an enclosing call that ends before a nested one", async ({
      onTestFinished,
    }) => {
      const { conn } = await openTwoConnections(onTestFinished);
      const manager = new DuckSettingsManager(conn);
      const name = "write_buffer_row_group_count";
      const initial = await get(conn, name);
      const { promise: started, resolve: start } =
        Promise.withResolvers<undefined>();
      const { promise: blocked, resolve: release } =
        Promise.withResolvers<undefined>();
      let nested: Promise<undefined> | undefined;
      await manager.withSessionSettings({ [name]: 7 }, async () => {
        // Not awaited: finishes after the enclosing call
        nested = manager.withSessionSettings({ [name]: 9 }, async () => {
          start(undefined);
          return await blocked;
        });
        await started;
      });

      // the nested call is still running
      await expect(get(conn, name)).resolves.toBe("9");

      release(undefined);
      await nested;

      await expect(get(conn, name)).resolves.toBe(initial);
    });

    it("should not run sql injected in a setting value", async ({
      onTestFinished,
    }) => {
      const { conn } = await openTwoConnections(onTestFinished);

      await expect(
        new DuckSettingsManager(conn).withSessionSettings(
          { default_order: "asc'; DROP TABLE x; --" },
          () => 1
        )
      ).rejects.toThrow(/Failed to set session setting 'default_order'/);
    });
  });

  type SettingRow = { value: string };
  const setting = sql<SettingRow>`
    SELECT current_setting('write_buffer_row_group_count')::VARCHAR AS value
  `;
  const manyRows = sql<{ id: number }>`
    SELECT range::INTEGER AS id FROM range(500000)
  `;
  const settings = { write_buffer_row_group_count: 7 } as const;

  const readSetting = async (ds: Pick<DuckdbDatasource, "queryOrThrow">) => {
    const { data } = await ds.queryOrThrow(setting);
    return data[0]?.value;
  };

  const readAll = async <T>(rows: AsyncIterable<T>) => {
    const all: T[] = [];
    for await (const row of rows) {
      all.push(row);
    }
    return all;
  };

  const createLogger = () => {
    const logger = {
      debug: vi.fn<() => void>(),
      warning: vi.fn<() => void>(),
      error: vi.fn<() => void>(),
    };
    return { ...logger, logger: logger as unknown as Logger };
  };

  /** A `CrossQuery` whose statement reads the setting, with one source. */
  const createCrossQuery = (duckdb: DuckdbDatasource) => {
    const datasource = {
      queryBuilder: createDummyKyselyDb<{ user: { id: number } }>("postgresql"),
      stream: async function* stream() {
        yield { id: 1 };
      },
    } as unknown as DatasourceInterface & {
      queryBuilder: Kysely<{ user: { id: number } }>;
    };
    const cross = new CrossQuery({ duckdb });
    const users = kyselySource(datasource, {
      query: (qb) => qb.selectFrom("user").select("id"),
      schema: z.strictObject({ id: z.int32() }),
    });
    const statement = cross.queryBuilder.with({ users }).sql(
      ({ ref }) => sql<SettingRow>`
        SELECT current_setting('write_buffer_row_group_count')::VARCHAR AS value
        FROM ${ref.users}
      `
    );
    return { cross, statement };
  };

  describe("withSessionSettings with a DuckdbConnectionManager", () => {
    // A released connection is counted a bit later
    const expectAllGivenBack = async (manager: DuckdbConnectionManager) => {
      await vi.waitFor(() => {
        expect(manager.getStats()).toMatchObject({ active: 0, waiting: 0 });
      });
    };

    const openManager = async (
      onTestFinished: (fn: () => Promise<void>) => void,
      params?: Omit<DuckdbConnectionManagerParams, "instance">
    ) => {
      const db = await openDuckdbTestMemoryDb({ threads: 1 });
      const manager = new DuckdbConnectionManager({
        instance: db.instance,
        ...params,
      });
      onTestFinished(async () => {
        await manager.close();
        db.close();
      });
      return { manager, ds: new DuckdbDatasource({ connection: manager }) };
    };

    it("should apply the settings to everything run in the callback", async ({
      onTestFinished,
    }) => {
      const { manager, ds } = await openManager(onTestFinished, {
        maxConnections: 1,
      });
      const { cross, statement } = createCrossQuery(ds);
      const { warning, logger } = createLogger();

      const values = await new DuckSettingsManager(ds, {
        logger,
      }).withSessionSettings(settings, async (pinned) => {
        const exporter = new QueryExporter({ datasource: ds });
        await exporter.toTable({
          sql: setting,
          table: new Table("exported"),
        });
        const exported = await pinned.queryOrThrow(
          sql<SettingRow>`SELECT value FROM exported`
        );
        const rows = await readAll(pinned.stream(setting));
        const tx = await ds.transactionOrThrow(readSetting);
        const { data } = await cross.queryOrThrow(statement);
        const crossRows = await readAll(cross.stream(statement));
        return {
          pinned: await readSetting(pinned),
          datasource: await readSetting(ds),
          stream: rows[0]?.value,
          transaction: tx.data,
          cross: data[0]?.value,
          crossStream: crossRows[0]?.value,
          toTable: exported.data[0]?.value,
        };
      });

      expect(values).toStrictEqual({
        pinned: "7",
        datasource: "7",
        stream: "7",
        transaction: "7",
        cross: "7",
        crossStream: "7",
        toTable: "7",
      });
      await expect(readSetting(ds)).resolves.toBe("5");

      await expectAllGivenBack(manager);

      expect(warning).not.toHaveBeenCalled();
    });

    it("should load a table with the connection of the datasource", async ({
      onTestFinished,
    }) => {
      const { ds } = await openManager(onTestFinished);
      const table = new Table("loaded");

      await new DuckSettingsManager(ds).withSessionSettings(
        settings,
        async (pinned) =>
          await new DuckTableLoader({ conn: pinned.getConnection() }).load({
            table,
            schema: z.object({ id: z.int32() }),
            rows: [{ id: 1 }, { id: 2 }],
          })
      );

      const { data } = await ds.queryOrThrow(sql`SELECT id FROM loaded`);

      expect(data).toStrictEqual([{ id: 1 }, { id: 2 }]);
    });

    it("should read the settings of the connection in use", async ({
      onTestFinished,
    }) => {
      const { ds } = await openManager(onTestFinished);
      const manager = new DuckSettingsManager(ds);
      const name = "write_buffer_row_group_count";

      const current = await manager.withSessionSettings(settings, () =>
        manager.getCurrentSettings([name])
      );

      expect(current).toStrictEqual({ [name]: "7" });
      await expect(manager.getCurrentSettings([name])).resolves.toStrictEqual({
        [name]: "5",
      });
    });

    it("should keep the nested calls on the same connection", async ({
      onTestFinished,
    }) => {
      // The nested call would wait for a second connection forever
      const { ds } = await openManager(onTestFinished, {
        maxConnections: 1,
        acquireTimeoutMs: 500,
      });
      const manager = new DuckSettingsManager(ds);

      const values = await manager.withSessionSettings(
        settings,
        async (pinned) => {
          const nested = await manager.withSessionSettings(
            { write_buffer_row_group_count: 9 },
            async (inner) => {
              return {
                isSame: inner.getConnection() === pinned.getConnection(),
                value: await readSetting(inner),
              };
            }
          );
          return { nested, after: await readSetting(pinned) };
        }
      );

      expect(values).toStrictEqual({
        nested: { isSame: true, value: "9" },
        after: "7",
      });
    });

    it("should run the concurrent calls on their own connection", async ({
      onTestFinished,
    }) => {
      const { manager, ds } = await openManager(onTestFinished, {
        maxConnections: 2,
      });
      const settingsManager = new DuckSettingsManager(ds);
      let running = 0;
      let maxRunning = 0;

      const values = await Promise.all(
        [6, 7, 8, 9].map((count) =>
          settingsManager.withSessionSettings(
            { write_buffer_row_group_count: count },
            async (pinned) => {
              maxRunning = Math.max(maxRunning, ++running);
              await sleep(20);
              const value = await readSetting(pinned);
              running--;
              return value;
            }
          )
        )
      );

      expect(values).toStrictEqual(["6", "7", "8", "9"]);
      expect(maxRunning).toBe(2);

      await expectAllGivenBack(manager);
    });

    it("should give the connection back when the callback or a setting fails", async ({
      onTestFinished,
    }) => {
      const { manager, ds } = await openManager(onTestFinished);
      const settingsManager = new DuckSettingsManager(ds);

      await expect(
        settingsManager.withSessionSettings(settings, () => {
          throw new Error("fn failure");
        })
      ).rejects.toThrow("fn failure");
      await expect(
        settingsManager.withSessionSettings(
          // @ts-expect-error global setting
          { threads: 2 },
          () => 1
        )
      ).rejects.toThrow(/^Failed to set session setting 'threads' - /);

      await expectAllGivenBack(manager);
    });

    it("should close a stream returned by the callback", async ({
      onTestFinished,
    }) => {
      const { manager, ds } = await openManager(onTestFinished);
      const { warning, logger } = createLogger();
      const settingsManager = new DuckSettingsManager(ds, { logger });

      const unread = await settingsManager.withSessionSettings(
        settings,
        (pinned) => pinned.stream(setting)
      );
      const halfRead = await settingsManager.withSessionSettings(
        settings,
        async (pinned) => {
          const rows = pinned.stream(manyRows);
          await rows.next();
          return rows;
        }
      );

      // rather than run without the settings
      await expect(readAll(unread)).rejects.toThrow(/Query failed/);
      await expect(readAll(halfRead)).rejects.toThrow(
        "The withConnection() callback has ended"
      );

      await expectAllGivenBack(manager);

      expect(warning).not.toHaveBeenCalled();
    });

    it("should not use the connection once it was given back", async ({
      onTestFinished,
    }) => {
      const { ds } = await openManager(onTestFinished, { idleTimeoutMs: 50 });
      const { debug, warning, logger } = createLogger();
      const { promise: blocked, resolve: release } =
        Promise.withResolvers<undefined>();
      let ended: Promise<undefined> | undefined;

      await expect(
        new DuckSettingsManager(ds, { logger }).withSessionSettings(
          settings,
          () => {
            ended = blocked;
            return blocked;
          }
        )
      ).rejects.toThrow(/without running anything/);

      release(undefined);
      await ended;
      await sleep(10);

      // only "Applied session settings"
      expect(debug).toHaveBeenCalledOnce();
      expect(warning).not.toHaveBeenCalled();
    });

    it("should restore the settings before a custom provider gets the connection back", async ({
      conn,
    }) => {
      const onRelease = vi.fn<() => Promise<unknown>>();
      const ds = new DuckdbDatasource({
        connection: {
          acquire: async () => {
            return {
              connection: conn,
              release: () => {
                void onRelease();
              },
            };
          },
        },
      });
      const { warning, logger } = createLogger();
      const values: unknown[] = [];
      onRelease.mockImplementation(async () => {
        const reader = await conn.runAndReadAll(setting.sql);
        values.push(reader.getRowObjects()[0]?.value);
      });

      await new DuckSettingsManager(ds, { logger }).withSessionSettings(
        settings,
        async (pinned) => {
          // left open: closed with the callback, then the settings are restored
          await pinned.stream(manyRows).next();
        }
      );

      await vi.waitFor(() => {
        expect(values).toStrictEqual(["5"]);
      });

      expect(warning).not.toHaveBeenCalled();
    });
  });

  describe("withSessionSettings with a single connection", () => {
    it("should give a datasource running on the connection", async ({
      conn,
    }) => {
      const ds = new DuckdbDatasource({ connection: conn });

      for (const duckdb of [conn, ds]) {
        const result = await new DuckSettingsManager(
          duckdb
        ).withSessionSettings(settings, async (pinned) => {
          return {
            isSame: pinned.getConnection() === conn,
            value: await readSetting(pinned),
          };
        });

        expect(result).toStrictEqual({ isSame: true, value: "7" });
        await expect(readSetting(ds)).resolves.toBe("5");
      }
    });

    it("should restore the settings after a failed transaction around the call", async ({
      conn,
    }) => {
      const ds = new DuckdbDatasource({ connection: conn });
      const { warning, logger } = createLogger();
      const manager = new DuckSettingsManager(ds, { logger });

      const { error } = await ds.transaction(async () => {
        await manager.withSessionSettings(settings, async (pinned) => {
          await pinned.queryOrThrow(sql`SELECT error('query failure')`);
        });
      });

      expect(error?.message).toMatch(/query failure/);
      await expect(readSetting(ds)).resolves.toBe("5");
      expect(warning).not.toHaveBeenCalled();
    });

    it("should restore the enclosing values after a failed transaction", async ({
      conn,
    }) => {
      const ds = new DuckdbDatasource({ connection: conn });
      const manager = new DuckSettingsManager(ds);

      const value = await manager.withSessionSettings(settings, async () => {
        await ds.transaction(async () => {
          await manager.withSessionSettings(
            { write_buffer_row_group_count: 9 },
            async (pinned) => {
              await pinned.queryOrThrow(sql`SELECT error('query failure')`);
            }
          );
        });
        return await readSetting(ds);
      });

      expect(value).toBe("7");
      await expect(readSetting(ds)).resolves.toBe("5");
    });

    it("should restore the settings once a stream left open has ended", async ({
      conn,
    }) => {
      const ds = new DuckdbDatasource({ connection: conn });
      const { warning, logger } = createLogger();
      const manager = new DuckSettingsManager(ds, { logger });

      // nested: the enclosing call can't wait for the stream it returns
      const rows = await manager.withSessionSettings(
        { preserve_insertion_order: false },
        async () =>
          await manager.withSessionSettings(settings, async (pinned) => {
            const stream = pinned.stream(manyRows);
            await stream.next();
            return stream;
          })
      );
      // sent before the end of the stream, it runs after the restore
      const value = readSetting(ds);

      await expect(readAll(rows)).resolves.toHaveLength(499_999);
      await expect(value).resolves.toBe("5");
      await expect(
        manager.getCurrentSettings(["preserve_insertion_order"])
      ).resolves.toStrictEqual({ preserve_insertion_order: "true" });
      expect(warning).not.toHaveBeenCalled();
    });

    it("should not fail the transaction around the call when a stream is left open", async ({
      conn,
    }) => {
      const ds = new DuckdbDatasource({ connection: conn });
      const manager = new DuckSettingsManager(ds);
      const initial = await readSetting(ds);
      await ds.queryOrThrow(sql`CREATE TABLE written (id INTEGER)`);

      const { error } = await ds.transaction(async (tx) => {
        await tx.queryOrThrow(sql`INSERT INTO written VALUES (1)`);
        const stream = await manager.withSessionSettings(
          settings,
          async (pinned) => {
            const rows = pinned.stream(manyRows);
            await rows.next();
            return rows;
          }
        );
        await stream.return?.(undefined);
        await tx.queryOrThrow(sql`INSERT INTO written VALUES (2)`);
      });

      expect(error).toBeUndefined();

      const { data } = await ds.queryOrThrow(
        sql<{ id: number }>`SELECT id FROM written ORDER BY id`
      );

      expect(data).toStrictEqual([{ id: 1 }, { id: 2 }]);
      await expect(readSetting(ds)).resolves.toBe(initial);
    });

    it("should log a restore that fails", async ({ onTestFinished }) => {
      const db = await openDuckdbTestMemoryDb({ threads: 1 });
      onTestFinished(() => {
        db.instance.closeSync();
      });
      const { warning, logger } = createLogger();

      await new DuckSettingsManager(db.conn, { logger }).withSessionSettings(
        settings,
        (pinned) => {
          pinned.getConnection().closeSync();
        }
      );

      await vi.waitFor(() => {
        expect(warning).toHaveBeenCalledExactlyOnceWith(
          expect.stringMatching(/^Failed to restore the session settings/),
          expect.objectContaining({ names: ["write_buffer_row_group_count"] })
        );
      });
    });
  });
});

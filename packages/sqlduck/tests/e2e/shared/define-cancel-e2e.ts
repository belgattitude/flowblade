import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { DuckDBConnection } from "@duckdb/node-api";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import {
  DuckdbConnectionManager,
  type DuckdbConnectionManagerParams,
} from "@flowblade/source-duckdb/connection-manager";
import type {
  KyselyDatasource,
  KyselyDatasourceDefaultOptions,
} from "@flowblade/source-kysely";
import { sql } from "@flowblade/sql-tag";
import { type RawBuilder, sql as kyselySql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as z from "zod";

import { openDuckdbTestMemoryDb } from "#tests/utils/create-duckdb-test-memory-db.ts";
import { createTestTempDir } from "#tests/utils/get-test-temp-dir.ts";

import { CrossQuery, kyselySource } from "../../../src/cross-query/index.ts";
import { QueryExporter } from "../../../src/export/query-exporter.ts";
import { KyselyQueryWithZodSchema } from "../../../src/integrations/kysely/index.ts";
import { Table } from "../../../src/objects/table.ts";

export type CancelE2eDb = { stock: { id: number } };

type Datasource = KyselyDatasource<CancelE2eDb>;

export type CancelE2eParams = {
  createDatasource: (options?: {
    defaultOptions?: KyselyDatasourceDefaultOptions;
  }) => Datasource;
  /** Run in a transaction: the queries on `stock` wait until its end. */
  lockTable: RawBuilder<unknown>;
  /** Number of queries waiting for a lock on the server. */
  countBlocked: RawBuilder<{ count: number }>;
};

/** On the only connection of a manager. */
const createDuck = (
  { instance }: DuckDBConnection,
  params?: Pick<
    DuckdbConnectionManagerParams,
    "idleTimeoutMs" | "maxLoadingConnections"
  >
) => {
  const manager = new DuckdbConnectionManager({
    instance,
    maxConnections: 1,
    ...params,
  });
  return { manager, duck: new DuckdbDatasource({ connection: manager }) };
};

/**
 * What must be cancelled and cleaned up when a call fails, on the server and
 * in DuckDB. The running queries are blocked by a lock: they never end by
 * themselves, whatever the speed of the machine.
 */
export const defineCancelE2e = ({
  createDatasource,
  lockTable,
  countBlocked,
}: CancelE2eParams): void => {
  const schema = z.strictObject({ id: z.int32() });
  let ds: Datasource;
  let duckConn: DuckDBConnection;
  let closeDuckdb: () => void;

  beforeAll(async () => {
    ds = createDatasource();
    await ds.queryOrThrow(kyselySql`CREATE TABLE stock (id INT PRIMARY KEY)`);
    await ds.queryOrThrow(kyselySql`INSERT INTO stock (id) VALUES (1), (2)`);
    ({ conn: duckConn, close: closeDuckdb } = await openDuckdbTestMemoryDb());
  });

  afterAll(async () => {
    closeDuckdb();
    await ds.queryOrThrow(kyselySql`DROP TABLE stock`);
    await ds.getConnection().destroy();
  });

  /** Run `fn` while the queries on `stock` are blocked. */
  const withBlockedTable = async (fn: () => Promise<void>) => {
    await ds.transactionOrThrow(async (tx) => {
      await tx.queryOrThrow(lockTable);
      await fn();
    });
  };

  const waitForBlocked = async (count: number) => {
    await vi.waitFor(
      async () => {
        const { data } = await ds.queryOneOrThrow(countBlocked);

        expect(data.count).toBe(count);
      },
      { timeout: 3000 }
    );
  };

  const stockSource = (from: Datasource) =>
    kyselySource(from, {
      query: (qb) => qb.selectFrom("stock").select("id"),
      schema,
    });

  /** Fails once the other source is running on the server. */
  const failingSource = () => {
    const datasource = {
      queryBuilder: ds.queryBuilder,
      async *stream() {
        await waitForBlocked(1);
        yield await Promise.reject<{ id: number }>(new Error("other failed"));
      },
    };
    return kyselySource(datasource as unknown as Datasource, {
      query: (qb) => qb.selectFrom("stock").select("id"),
      schema,
    });
  };

  const countDuckdbTables = async () => {
    const reader = await duckConn.runAndReadAll("FROM duckdb_tables()");
    return reader.currentRowCount;
  };

  const queryBoth = async (
    stock: Datasource,
    params?: Pick<
      ConstructorParameters<typeof CrossQuery>[0],
      "duckdb" | "storage"
    >
  ) => {
    const cross = new CrossQuery({
      duckdb: duckConn,
      ...params,
      concurrency: 2,
    });
    return await cross.query(
      cross.queryBuilder
        .with({ stock: stockSource(stock), failing: failingSource() })
        .sql(({ ref }) => sql`SELECT * FROM ${ref.stock}, ${ref.failing}`)
    );
  };

  it("cancels the query of the other source on the server", async () => {
    await withBlockedTable(async () => {
      const { error } = await queryBoth(ds);

      expect(error?.message).toContain("other failed");

      // still blocked: it can't have ended by itself
      await waitForBlocked(0);
      await expect(countDuckdbTables()).resolves.toBe(0);
    });
  });

  it("leaves the transaction of the other source usable", async () => {
    // the transactions have the default options of their datasource
    const own = createDatasource({
      defaultOptions: { query: { inflightQueryAbortStrategy: "cancel query" } },
    });
    // the callback handles the failure of the source
    const onFailedQuery = { onFailedQuery: "commit" } as const;
    const { data, error } = await own.transaction(async (tx) => {
      await withBlockedTable(async () => {
        const failed = await queryBoth(tx as unknown as Datasource);

        expect(failed.error?.message).toContain("other failed");

        // the time a cancellation would take to reach the blocked query
        await sleep(500);
        // not cancelled: it still waits for the lock
        await waitForBlocked(1);
      });
      const next = await tx.queryOrThrow(kyselySql`SELECT 1 AS ok`);
      return next.data;
    }, onFailedQuery);

    expect(error).toBeUndefined();
    expect(data).toStrictEqual([{ ok: 1 }]);

    await own.getConnection().destroy();
  });

  describe("with the only connection of a DuckdbConnectionManager", () => {
    it("cleans up a transaction that fails", async () => {
      const directory = await createTestTempDir("manager-");
      const { manager, duck } = createDuck(duckConn);
      await withBlockedTable(async () => {
        const { error } = await duck.transaction(async (tx) => {
          const result = await queryBoth(ds, {
            duckdb: tx.getConnection(),
            storage: { directory },
          });
          if (result.error !== undefined) {
            throw new Error(result.error.message);
          }
        });

        expect(error?.code).toBe("ROLLED_BACK");
        expect(error?.message).toContain("other failed");

        await waitForBlocked(0);
        const { data } = await duck.queryOrThrow(
          sql`SELECT database_name FROM duckdb_databases() WHERE database_name LIKE 'crossquery%'`
        );

        expect(data).toStrictEqual([]);
        await expect(countDuckdbTables()).resolves.toBe(0);
      });

      await manager.close();
      await rm(directory, { recursive: true, force: true });
    });

    it("stays free while the sources of several calls load", async () => {
      const { manager, duck } = createDuck(duckConn);
      const cross = new CrossQuery({ duckdb: duck });
      const statement = cross.queryBuilder
        .with({ stock: stockSource(ds) })
        .sql(({ ref }) => sql`SELECT id FROM ${ref.stock} ORDER BY id`);
      const calls: ReturnType<typeof cross.query>[] = [];
      await withBlockedTable(async () => {
        calls.push(cross.query(statement), cross.query(statement));
        // both wait for the server
        await waitForBlocked(2);

        expect(manager.getStats()).toMatchObject({ active: 0, loading: 2 });
        await expect(
          duck.queryOrThrow(sql`SELECT 1 AS one`)
        ).resolves.toMatchObject({ data: [{ one: 1 }] });
      });
      const results = await Promise.all(calls);

      expect(
        results.map(({ data, error }) => error?.message ?? data)
      ).toStrictEqual(results.map(() => [{ id: 1 }, { id: 2 }]));
      await expect(countDuckdbTables()).resolves.toBe(0);

      await cross.close();
      await manager.close();
    });

    it("gives the place of an aborted call to the next one", async () => {
      const { manager, duck } = createDuck(duckConn, {
        maxLoadingConnections: 1,
      });
      const cross = new CrossQuery({ duckdb: duck });
      const statement = cross.queryBuilder
        .with({ stock: stockSource(ds) })
        .sql(
          ({ ref }) =>
            sql<{ id: number }>`SELECT id FROM ${ref.stock} ORDER BY id`
        );
      const controller = new AbortController();
      const calls: ReturnType<typeof cross.query>[] = [];
      await withBlockedTable(async () => {
        const blocked = cross.query(statement, { signal: controller.signal });
        await waitForBlocked(1);
        calls.push(
          cross.query(statement),
          cross.query(statement),
          cross.query(statement, { priority: "high" })
        );

        expect(manager.getStats()).toMatchObject({ loading: 1, waiting: 3 });

        controller.abort();

        await expect(blocked).resolves.toMatchObject({
          error: { code: "ABORTED" },
        });

        // its query is cancelled, the one of the next call is now blocked
        await vi.waitFor(() => {
          expect(manager.getStats()).toMatchObject({ loading: 1, waiting: 2 });
        });
        await waitForBlocked(1);
      });
      const results = await Promise.all(calls);

      expect(
        results.map(({ data, error }) => error?.message ?? data)
      ).toStrictEqual(results.map(() => [{ id: 1 }, { id: 2 }]));
      expect(manager.getStats()).toMatchObject({ active: 0, loading: 0 });
      await expect(countDuckdbTables()).resolves.toBe(0);

      await cross.close();
      await manager.close();
    });

    it("doesn't wait forever for a source that doesn't answer", async () => {
      const { manager, duck } = createDuck(duckConn, { idleTimeoutMs: 1000 });
      await withBlockedTable(async () => {
        const querying = duck.withConnection(async (held) => {
          const cross = new CrossQuery({ duckdb: held });
          return await cross.query(
            cross.queryBuilder
              .with({ stock: stockSource(ds) })
              .sql(({ ref }) => sql`SELECT * FROM ${ref.stock}`)
          );
        });
        await waitForBlocked(1);
        const { error } = await querying;

        expect(error).toMatchObject({
          code: "ABORTED",
          cause: { name: "DuckdbIdleTimeoutError" },
        });

        // still blocked: it can't have ended by itself
        await waitForBlocked(0);
        await expect(countDuckdbTables()).resolves.toBe(0);
        // the connection is given back
        await expect(
          duck.queryOrThrow(sql`SELECT 1 AS one`)
        ).resolves.toMatchObject({ data: [{ one: 1 }] });
      });

      await manager.close();
    });
  });

  it("exports to a table, that a blocked source leaves untouched", async () => {
    const datasource = new DuckdbDatasource({ connection: duckConn });
    const cross = new CrossQuery({ duckdb: datasource });
    const exporter = new QueryExporter({ datasource });
    const params = {
      source: cross.queryBuilder
        .with({ stock: stockSource(ds) })
        .sql(({ ref }) => sql`SELECT id * 10 AS tenfold FROM ${ref.stock}`),
      table: new Table({ name: "exported_stock" }),
      mode: "createOrReplace",
    } as const;

    await expect(exporter.toTable(params)).resolves.toMatchObject({
      rowCount: 2,
    });

    await withBlockedTable(async () => {
      const exporting = exporter
        .toTable({ ...params, timeout: 1000 })
        .catch((error: unknown) => error);
      await waitForBlocked(1);

      await expect(exporting).resolves.toMatchObject({
        cause: expect.objectContaining({ name: "TimeoutError" }) as unknown,
      });

      // cancelled on the server
      await waitForBlocked(0);
    });

    await expect(
      datasource.queryOrThrow(sql`FROM exported_stock ORDER BY tenfold`)
    ).resolves.toMatchObject({ data: [{ tenfold: 10 }, { tenfold: 20 }] });

    await datasource.queryOrThrow(sql`DROP TABLE exported_stock`);
    await vi.waitFor(async () => {
      await expect(countDuckdbTables()).resolves.toBe(0);
    });
    await cross.close();
  });

  it("ends an export in time, whatever holds the DuckDB connection", async () => {
    const directory = await createTestTempDir("export-timeout-");
    const datasource = new DuckdbDatasource({ connection: duckConn });
    const exporter = new QueryExporter({ datasource });
    await withBlockedTable(async () => {
      const exporting = exporter
        .toFile({
          source: new KyselyQueryWithZodSchema({
            query: ds.queryBuilder.selectFrom("stock").select("id"),
            schema,
          }),
          format: { type: "csv" },
          file: path.join(directory, "stock.csv"),
          timeout: 1000,
        })
        .catch((error: unknown) => error);
      await waitForBlocked(1);
      // gets the connection before the export can drop its table
      const gate = Promise.withResolvers<undefined>();
      const transaction = datasource.transaction(async () => {
        await gate.promise;
      });
      const outcome = await Promise.race([exporting, sleep(5000, "waiting")]);
      gate.resolve(undefined);
      await transaction;

      expect(outcome).toMatchObject({
        cause: expect.objectContaining({ name: "TimeoutError" }) as unknown,
      });
    });

    await expect(readdir(directory)).resolves.toStrictEqual([]);
    await vi.waitFor(async () => {
      await expect(countDuckdbTables()).resolves.toBe(0);
    });

    await rm(directory, { recursive: true, force: true });
  });
};

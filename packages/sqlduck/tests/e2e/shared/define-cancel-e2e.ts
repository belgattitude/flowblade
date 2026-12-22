import { mkdtemp, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { DuckDBConnection } from "@duckdb/node-api";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import type {
  KyselyDatasource,
  KyselyDatasourceDefaultOptions,
} from "@flowblade/source-kysely";
import { sql } from "@flowblade/sql-tag";
import { type RawBuilder, sql as kyselySql } from "kysely";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import * as z from "zod";

import { openDuckdbTestMemoryDb } from "#tests/utils/create-duckdb-test-memory-db.ts";
import { testTempDir } from "#tests/utils/get-test-temp-dir.ts";

import { CrossQuery, kyselySource } from "../../../src/cross-query/index.ts";
import { QueryExporter } from "../../../src/export/query-exporter.ts";
import { KyselyQueryWithZodSchema } from "../../../src/integrations/kysely/index.ts";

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

  const queryBoth = async (stock: Datasource) => {
    const cross = new CrossQuery({ duckdb: duckConn, concurrency: 2 });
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
    const next = Promise.withResolvers<{ data: unknown; error: unknown }>();
    await own.transaction(async (tx) => {
      await withBlockedTable(async () => {
        const { error } = await queryBoth(tx as unknown as Datasource);

        expect(error?.message).toContain("other failed");

        // the time a cancellation would take to reach the blocked query
        await sleep(500);
      });
      const { data, error } = await tx.query(kyselySql`SELECT 1 AS ok`);
      next.resolve({ data, error });
    });

    await expect(next.promise).resolves.toStrictEqual({
      data: [{ ok: 1 }],
      error: undefined,
    });

    await own.getConnection().destroy();
  });

  it("ends an export in time, whatever holds the DuckDB connection", async () => {
    const directory = await mkdtemp(path.join(testTempDir, "export-timeout-"));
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

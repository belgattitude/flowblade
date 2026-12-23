import type { QColumnDefinition } from "@flowblade/core";
import { CamelCasePlugin, type RawBuilder, sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { KyselyDatasource } from "../../../src";

type Params = {
  createDatasource: () => KyselyDatasource<unknown>;
  /** Without a `FROM`, with the columns of `expected`. */
  select: RawBuilder<Record<string, unknown>>;
  expected: QColumnDefinition[];
};

const getJsType = (value: unknown): string => {
  if (value instanceof Date) {
    return "date";
  }
  return value instanceof Uint8Array ? "bytes" : typeof value;
};

/**
 * The column model of the results, from what the driver tells.
 */
export const defineColumnModelE2e = ({
  createDatasource,
  select,
  expected,
}: Params): void => {
  describe("column model", () => {
    let ds: KyselyDatasource<unknown>;
    const empty = sql`SELECT * FROM (${select}) t WHERE 1 = 0`;

    beforeAll(() => {
      ds = createDatasource();
    });

    afterAll(async () => {
      await ds.getConnection().destroy();
    });

    it("should describe the columns as they are delivered", async () => {
      expect(ds.features.columnModel).toBe(true);
      const { data, meta } = await ds.queryOneOrThrow(select);
      expect(meta.columnModel?.toJSON()).toStrictEqual(expected);

      for (const column of meta.columnModel ?? []) {
        const value = data[column.id];
        expect([column.id, meta.columnModel?.getJsType(column.id)]).toEqual([
          column.id,
          getJsType(value),
        ]);
      }
    });

    it("should be the same without rows", async () => {
      const { data, meta } = await ds.queryOrThrow(empty);
      expect(data).toStrictEqual([]);
      expect(
        meta.columnModel?.columns.map(({ id, type }) => {
          return { id, type };
        })
      ).toStrictEqual(
        expected.map(({ id, type }) => {
          return { id, type };
        })
      );
    });

    it("should describe the queries of a transaction", async () => {
      const { data } = await ds.transactionOrThrow(async (tx) => {
        const { meta } = await tx.queryOrThrow(select);
        return meta.columnModel?.ids();
      });
      expect(data).toStrictEqual(expected.map(({ id }) => id));
    });

    it("should not mix the queries running at the same time", async () => {
      const results = await Promise.all(
        Array.from({ length: 20 }, async (_, index) => {
          const name = `c${index}`;
          const { meta } = await ds.queryOrThrow(
            sql`SELECT 1 AS ${sql.ref(name)}`
          );
          return [name, ...(meta.columnModel?.ids() ?? [])];
        })
      );
      expect(results.every(([name, id]) => name === id)).toBe(true);
    });

    it("should follow a plugin renaming the columns", async () => {
      const camelCaseDs = new KyselyDatasource({
        connection: ds.getConnection().withPlugin(new CamelCasePlugin()),
      });
      const { data, meta } = await camelCaseDs.queryOneOrThrow(
        sql`SELECT 1 AS first_id, 'a' AS last_name`
      );
      expect(data).toStrictEqual({ firstId: 1, lastName: "a" });
      expect(meta.columnModel?.ids()).toStrictEqual(["firstId", "lastName"]);
    });

    it("should be skipped with includeColumns: false", async () => {
      const { meta } = await ds.queryOrThrow(select, { includeColumns: false });
      expect(meta.columnModel).toBeUndefined();
    });
  });
};

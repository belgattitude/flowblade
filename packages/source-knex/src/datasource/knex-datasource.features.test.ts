import knex from "knex";
import { Pool } from "pg";
import { describe, expect, it } from "vitest";

import { KnexDatasource } from "./knex-datasource.ts";

const standardLevels = [
  "read uncommitted",
  "read committed",
  "repeatable read",
  "serializable",
];

describe("KnexDatasource features", () => {
  it.for([
    [
      "pg",
      {
        isolationLevels: standardLevels,
        accessMode: true,
        columnModel: true,
        streamCancellation: true,
      },
    ],
    [
      "mysql2",
      {
        isolationLevels: standardLevels,
        accessMode: true,
        columnModel: true,
        streamCancellation: true,
      },
    ],
    [
      "mssql",
      {
        isolationLevels: [...standardLevels, "snapshot"],
        accessMode: false,
        columnModel: true,
        streamCancellation: true,
      },
    ],
    [
      "better-sqlite3",
      {
        isolationLevels: [],
        accessMode: false,
        columnModel: false,
        streamCancellation: false,
      },
    ],
    // not known: only what doesn't depend on the database
    [
      "redshift",
      {
        isolationLevels: [],
        accessMode: false,
        columnModel: false,
        streamCancellation: false,
      },
    ],
  ] as const)("should be the ones of %s", ([client, expected]) => {
    const ds = new KnexDatasource({ connection: knex({ client }) });

    expect(ds.features).toStrictEqual({
      ...expected,
      transactions: true,
      savepoints: true,
      queryRetry: true,
      queryCancellation: false,
      streaming: true,
    });
  });

  it.each([
    ["pg", false],
    ["mysql2", false],
    ["mssql", true],
  ])(
    "should tell if a stream can be cancelled in a transaction of %s",
    (client, expected) => {
      const connection = Object.assign(knex({ client }), {
        isTransaction: true,
      });
      const { features } = new KnexDatasource({ connection });

      expect(features.streamCancellation).toBe(expected);
    }
  );

  it("should not cancel a stream with a connectionPool", () => {
    const connection = knex({ client: "pg", connectionPool: new Pool() });
    const { features } = new KnexDatasource({ connection });

    expect(features.streamCancellation).toBe(false);
  });
});

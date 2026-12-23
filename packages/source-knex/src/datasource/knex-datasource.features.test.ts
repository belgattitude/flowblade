import knex from "knex";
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
      { isolationLevels: standardLevels, accessMode: true, columnModel: true },
    ],
    [
      "mysql2",
      { isolationLevels: standardLevels, accessMode: true, columnModel: true },
    ],
    [
      "mssql",
      {
        isolationLevels: [...standardLevels, "snapshot"],
        accessMode: false,
        columnModel: true,
      },
    ],
    [
      "better-sqlite3",
      { isolationLevels: [], accessMode: false, columnModel: false },
    ],
    // not known: only what doesn't depend on the database
    [
      "redshift",
      { isolationLevels: [], accessMode: false, columnModel: false },
    ],
  ] as const)("should be the ones of %s", ([client, expected]) => {
    const ds = new KnexDatasource({ connection: knex({ client }) });

    expect(ds.features).toStrictEqual({
      ...expected,
      transactions: true,
      savepoints: true,
      queryRetry: true,
      queryCancellation: false,
    });
  });
});

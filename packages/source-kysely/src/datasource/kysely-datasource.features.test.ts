import {
  Kysely,
  MysqlDialect,
  type MysqlDialectConfig,
  PostgresDialect,
  type PostgresDialectConfig,
  SqliteDialect,
} from "kysely";
import { describe, expect, it } from "vitest";

import { createKyselyMssqlDialect } from "../utils/create-kysely-mssql-dialect.ts";
import { KyselyDatasource } from "./kysely-datasource.ts";

const standardLevels = [
  "read uncommitted",
  "read committed",
  "repeatable read",
  "serializable",
];

describe("KyselyDatasource features", () => {
  it.for([
    {
      name: "Postgres",
      dialect: new PostgresDialect({} as PostgresDialectConfig),
      expected: {
        isolationLevels: standardLevels,
        accessMode: true,
        queryCancellation: true,
        streaming: true,
        streamCancellation: true,
        columnModel: true,
      },
    },
    {
      name: "MySQL",
      dialect: new MysqlDialect({} as MysqlDialectConfig),
      expected: {
        isolationLevels: standardLevels,
        accessMode: true,
        queryCancellation: true,
        streaming: true,
        streamCancellation: true,
        columnModel: true,
      },
    },
    {
      name: "SQL Server",
      dialect: createKyselyMssqlDialect({
        tediousConfig: { server: "localhost" },
      }),
      expected: {
        isolationLevels: [...standardLevels, "snapshot"],
        accessMode: false,
        queryCancellation: true,
        streaming: true,
        streamCancellation: true,
        columnModel: true,
      },
    },
    {
      name: "SQLite",
      dialect: new SqliteDialect({ database: {} as never }),
      expected: {
        isolationLevels: [],
        accessMode: false,
        queryCancellation: false,
        streaming: true,
        streamCancellation: false,
        columnModel: false,
      },
    },
  ])("should be the ones of $name", ({ dialect, expected }) => {
    const ds = new KyselyDatasource({ connection: new Kysely({ dialect }) });

    expect(ds.features).toStrictEqual({
      ...expected,
      transactions: true,
      savepoints: true,
      queryRetry: true,
    });
  });
});

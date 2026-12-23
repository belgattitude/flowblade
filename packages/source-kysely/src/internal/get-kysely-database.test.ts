import {
  MssqlAdapter,
  MysqlAdapter,
  PGliteAdapter,
  PostgresAdapter,
  SqliteAdapter,
} from "kysely";
import { describe, expect, it } from "vitest";

import { getKyselyDatabase } from "./get-kysely-database.ts";

describe(getKyselyDatabase, () => {
  it("should tell the database of each dialect", () => {
    expect(getKyselyDatabase(new PostgresAdapter())).toBe("postgres");
    expect(getKyselyDatabase(new PGliteAdapter())).toBe("postgres");
    expect(getKyselyDatabase(new MysqlAdapter())).toBe("mysql");
    expect(getKyselyDatabase(new MssqlAdapter())).toBe("mssql");
    expect(getKyselyDatabase(new SqliteAdapter())).toBe("sqlite");
  });

  it("should not guess for another dialect", () => {
    expect(getKyselyDatabase({})).toBeUndefined();
  });
});

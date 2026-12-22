import type { DatasourceInterface } from "@flowblade/core";
import { describe, expect, it } from "vitest";
import * as z from "zod";

import { createDummyKyselyDb } from "#tests/utils/create-dummy-kysely-db.ts";

import { detectKyselySourceDatabase, kyselySource } from "./kysely-source.ts";

type DB = { user: { id: number; name: string } };

const schema = z.strictObject({ id: z.int32(), name: z.string() });

const datasource = (type: "postgresql" | "mssql" | "sqlite") =>
  ({
    queryBuilder: createDummyKyselyDb<DB>(type),
  }) as unknown as DatasourceInterface & {
    queryBuilder: ReturnType<typeof createDummyKyselyDb<DB>>;
  };

describe("detectKyselySourceDatabase", () => {
  it.each([
    ["postgresql", "kysely/pg"],
    ["mssql", "kysely/mssql"],
    ["sqlite", "kysely/sqlite"],
  ] as const)("detects %s as %s", (type, expected) => {
    expect(detectKyselySourceDatabase(createDummyKyselyDb<DB>(type))).toBe(
      expected
    );
  });

  it.each([
    ["postgresql", "kysely/pg"],
    ["mssql", "kysely/mssql"],
    ["sqlite", "kysely/sqlite"],
  ] as const)(
    "detects %s as %s when the class names are minified",
    (type, expected) => {
      const { adapter } = createDummyKyselyDb<DB>(type).getExecutor();
      // what a minifier does to `PostgresAdapter`: another name, same adapter
      const minified = Object.create(adapter, {
        constructor: { value: { name: "a" } },
      }) as object;

      expect(
        detectKyselySourceDatabase({
          getExecutor: () => {
            return { adapter: minified };
          },
        })
      ).toBe(expected);
    }
  );

  it("detects mysql by its capabilities", () => {
    const adapter = {
      supportsOutput: false,
      supportsReturning: false,
      supportsTransactionalDdl: false,
    };

    expect(
      detectKyselySourceDatabase({
        getExecutor: () => {
          return { adapter };
        },
      })
    ).toBe("kysely/mysql");
  });

  it("falls back to kysely when the dialect is unknown or it isn't kysely", () => {
    const custom = {
      getExecutor: () => {
        return { adapter: { constructor: { name: "CustomAdapter" } } };
      },
    };

    expect(detectKyselySourceDatabase(custom)).toBe("kysely");
    expect(detectKyselySourceDatabase({})).toBe("kysely");
    expect(detectKyselySourceDatabase(undefined)).toBe("kysely");
    expect(
      detectKyselySourceDatabase({
        getExecutor: () => {
          throw new Error("boom");
        },
      })
    ).toBe("kysely");
  });
});

describe("kyselySource sourceDatabase", () => {
  const query = (qb: ReturnType<typeof createDummyKyselyDb<DB>>) =>
    qb.selectFrom("user").select(["id", "name"]);

  it("is detected from the datasource", () => {
    expect(
      kyselySource(datasource("postgresql"), { query, schema }).sourceDatabase
    ).toBe("kysely/pg");
    expect(
      kyselySource(datasource("mssql"), { query, schema }).sourceDatabase
    ).toBe("kysely/mssql");
  });

  it("can be named", () => {
    expect(
      kyselySource(datasource("postgresql"), {
        query,
        schema,
        sourceDatabase: "kysely/pg:reporting",
      }).sourceDatabase
    ).toBe("kysely/pg:reporting");
  });
});

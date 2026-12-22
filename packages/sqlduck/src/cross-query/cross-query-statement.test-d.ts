import type { DatasourceInterface } from "@flowblade/core";
import type { SqlTag } from "@flowblade/sql-tag";
import type { Kysely } from "kysely";
import { describe, expectTypeOf, it } from "vitest";
import * as z from "zod";

import type { CrossQueryStatement } from "./cross-query-statement.ts";
import type { CrossQuery } from "./cross-query.ts";
import { kyselySource } from "./kysely-source.ts";
import type { CrossQueryTables } from "./types.ts";

type PgDB = {
  user: { id: number; name: string; email: string | null };
  order: { user_id: number; total: number };
};
declare const dsPg: DatasourceInterface & { queryBuilder: Kysely<PgDB> };
declare const cross: CrossQuery;
declare const sqlOfIds: SqlTag<{ id: number }[]>;
declare const sqlOfAnything: SqlTag<unknown[]>;

const users = kyselySource(dsPg, {
  query: (qb) => qb.selectFrom("user").select(["id", "name", "email"]),
  schema: z.strictObject({
    id: z.int32(),
    name: z.string(),
    email: z.string().nullable(),
  }),
});
const orders = kyselySource(dsPg, {
  query: (qb) => qb.selectFrom("order").select(["user_id", "total"]),
  schema: z.strictObject({ user_id: z.int32(), total: z.int32() }),
});

describe("CrossQueryTables", () => {
  it("gives the rows of every source, by alias", () => {
    expectTypeOf<
      CrossQueryTables<{ users: typeof users; orders: typeof orders }>
    >().toEqualTypeOf<{
      users: { id: number; name: string; email: string | null };
      orders: { user_id: number; total: number };
    }>();
  });
});

describe("statement.kysely()", () => {
  const builder = cross.queryBuilder.with({ users, orders });

  it("infers the rows from the select", () => {
    const statement = builder.kysely(({ db }) =>
      db
        .selectFrom("users as u")
        .innerJoin("orders as o", "o.user_id", "u.id")
        .select(["u.name", "o.total", "u.email"])
    );

    expectTypeOf(statement).toEqualTypeOf<
      CrossQueryStatement<
        { name: string; total: number; email: string | null }[]
      >
    >();
  });

  it("gives the typed tables and the refs to the callback", () => {
    builder.kysely(({ db, ref, tables }) => {
      expectTypeOf(db).toEqualTypeOf<
        Kysely<CrossQueryTables<{ users: typeof users; orders: typeof orders }>>
      >();
      expectTypeOf(ref).toHaveProperty("users");
      expectTypeOf(tables).toHaveProperty("orders");

      return db.selectFrom("users").select("id");
    });
  });

  it("rejects an unknown table or column", () => {
    builder.kysely(({ db }) =>
      // @ts-expect-error unknown table
      // oxlint-disable-next-line typescript/no-unsafe-return -- the error is the point
      db.selectFrom("nope").select("id")
    );
    builder.kysely(({ db }) =>
      // @ts-expect-error unknown column
      // oxlint-disable-next-line typescript/no-unsafe-return -- the error is the point
      db.selectFrom("users").select("nope")
    );
    builder.kysely(({ db }) =>
      // @ts-expect-error the column of another source
      // oxlint-disable-next-line typescript/no-unsafe-return -- the error is the point
      db.selectFrom("users").select("total")
    );
  });

  it("uses the aliases of the sources, not the tables of the databases", () => {
    builder.kysely(({ db }) =>
      // @ts-expect-error `user` is the table of the database, not a source
      // oxlint-disable-next-line typescript/no-unsafe-return -- the error is the point
      db.selectFrom("user").select("id")
    );
  });

  it("must return a Kysely query", () => {
    // @ts-expect-error not compilable
    builder.kysely(() => "select 1");
  });
});

describe("statement.sql()", () => {
  it("infers the rows from the sql tag", () => {
    const statement = cross.queryBuilder.with({ users }).sql(() => sqlOfIds);

    expectTypeOf(statement).toEqualTypeOf<
      CrossQueryStatement<{ id: number }[]>
    >();
  });

  it("types the aliases of the refs", () => {
    cross.queryBuilder.with({ users }).sql(({ ref, tables }) => {
      expectTypeOf(ref).toHaveProperty("users");
      expectTypeOf(tables).toHaveProperty("users");
      expectTypeOf(ref).not.toHaveProperty("orders");

      return sqlOfAnything;
    });
  });
});

describe("datasource methods", () => {
  it("infer the rows of the statement", async () => {
    const statement = cross.queryBuilder
      .with({ users })
      .kysely(({ db }) => db.selectFrom("users").select(["id", "name"]));

    const result = await cross.query(statement);
    if (result.error === undefined) {
      expectTypeOf(result.data).toEqualTypeOf<{ id: number; name: string }[]>();
    }
    const { data } = await cross.queryOrThrow(statement);

    expectTypeOf(data).toEqualTypeOf<{ id: number; name: string }[]>();

    const one = await cross.queryOne(statement);
    if (one.error === undefined) {
      expectTypeOf(one.data).toEqualTypeOf<{
        id: number;
        name: string;
      } | null>();
    }
    for await (const row of cross.stream(statement)) {
      expectTypeOf(row).toEqualTypeOf<{ id: number; name: string }>();
    }
  });

  it("is a datasource", () => {
    expectTypeOf(cross).toExtend<DatasourceInterface>();
  });
});

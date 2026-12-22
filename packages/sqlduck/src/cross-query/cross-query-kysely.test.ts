import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { DuckDBConnection } from "@duckdb/node-api";
import type { DatasourceInterface } from "@flowblade/core";
import { DuckdbDatasource } from "@flowblade/source-duckdb";
import { sql } from "@flowblade/sql-tag";
import { sql as ksql } from "kysely";
import type { Kysely } from "kysely";
import { describe, expect, vi } from "vitest";
import * as z from "zod";

import { createDummyKyselyDb } from "#tests/utils/create-dummy-kysely-db.ts";
import { createDuckTestIsolated } from "#tests/utils/duck-test.ts";

import { QueryExporter } from "../export/query-exporter.ts";
import { CrossQuery } from "./cross-query.ts";
import { kyselySource } from "./kysely-source.ts";

const it = createDuckTestIsolated();

type PgDB = {
  user: { id: number; name: string };
  order: { user_id: number; total: number };
};

const createDatasource = () => {
  const db = createDummyKyselyDb<PgDB>("postgresql");
  const rows: Record<string, () => AsyncGenerator> = {
    user: async function* users() {
      yield { id: 1, name: "a" };
      yield { id: 2, name: "b" };
      yield { id: 3, name: "c" };
    },
    order: async function* orders() {
      yield { user_id: 1, total: 10 };
      yield { user_id: 1, total: 5 };
      yield { user_id: 2, total: 7 };
    },
  };
  const stream = vi.fn<
    (query: { compile: () => { sql: string } }) => AsyncGenerator
  >((query) => {
    const table = /from "(\w+)"/.exec(query.compile().sql)?.[1] ?? "";
    return rows[table]?.() ?? (async function* empty() {})();
  });
  return {
    queryBuilder: db,
    stream,
  } as unknown as DatasourceInterface & {
    queryBuilder: Kysely<PgDB>;
    stream: typeof stream;
  };
};

const createSources = (
  ds: ReturnType<typeof createDatasource>,
  cache?: { namespace: string; ttl: "10m" }
) => {
  return {
    users: kyselySource(ds, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
      ...(cache === undefined ? {} : { cache }),
    }),
    orders: kyselySource(ds, {
      query: (qb) => qb.selectFrom("order").select(["user_id", "total"]),
      schema: z.strictObject({ user_id: z.int32(), total: z.int32() }),
    }),
  };
};

const countTables = async (conn: DuckDBConnection, prefix: string) => {
  const reader = await conn.runAndReadAll(
    `SELECT count(*) AS count FROM duckdb_tables() WHERE table_name LIKE '\\${prefix}%' ESCAPE '\\'`
  );
  return Number(reader.getRowObjectsJS()[0]?.count);
};

describe("CrossQuery kysely statements", () => {
  it("joins the sources with a typed Kysely query", async ({ conn }) => {
    const cross = new CrossQuery({ duckdb: conn });
    const statement = cross.queryBuilder
      .with(createSources(createDatasource()))
      .kysely(({ db }) =>
        db
          .selectFrom("users as u")
          .innerJoin("orders as o", "o.user_id", "u.id")
          .select((eb) => [
            "u.name",
            eb.cast<number>(eb.fn.sum("o.total"), "integer").as("total"),
          ])
          .where("u.id", ">", 0)
          .groupBy("u.name")
          .orderBy("total", "desc")
          .limit(10)
      );

    const result = await cross.query(statement);

    expect(result.error).toBeUndefined();
    expect(result.data).toStrictEqual([
      { name: "a", total: 15 },
      { name: "b", total: 7 },
    ]);

    // the sql span is the compiled query, on the generated table names
    const [span] = result.meta.getSpansByType("sql");

    expect(span?.sql).toMatch(/from _mat_users_[a-z0-9]+ as "u"/);
    await expect(countTables(conn, "_mat_")).resolves.toBe(0);
  });

  it("gives the same rows as sql()", async ({ conn }) => {
    const cross = new CrossQuery({ duckdb: conn });
    const sources = createSources(createDatasource());
    const withKysely = cross.queryBuilder
      .with(sources)
      .kysely(({ db }) =>
        db
          .selectFrom("users")
          .innerJoin("orders", "orders.user_id", "users.id")
          .select(["users.name", "orders.total"])
          .orderBy("orders.total")
      );
    const withSql = cross.queryBuilder.with(sources).sql(
      ({ ref }) => sql<{ name: string; total: number }>`
        SELECT u.name, o.total FROM ${ref.users} u
        JOIN ${ref.orders} o ON o.user_id = u.id ORDER BY o.total`
    );

    const a = await cross.queryOrThrow(withKysely);
    const b = await cross.queryOrThrow(withSql);

    expect(a.data).toStrictEqual(b.data);
    expect(a.data).toStrictEqual([
      { name: "a", total: 5 },
      { name: "b", total: 7 },
      { name: "a", total: 10 },
    ]);
  });

  it("supports CTEs, subqueries and Kysely sql fragments with parameters", async ({
    conn,
  }) => {
    const cross = new CrossQuery({ duckdb: conn });
    const statement = cross.queryBuilder
      .with(createSources(createDatasource()))
      .kysely(({ db }) =>
        db
          .with("big", (qb) =>
            qb
              .selectFrom("orders")
              .select(["user_id", "total"])
              .where("total", ">", 6)
          )
          .selectFrom("users as u")
          .leftJoin("big", "big.user_id", "u.id")
          .select(["u.id", ksql<string>`upper(u.name)`.as("up"), "big.total"])
          .where("u.id", "in", (qb) =>
            qb
              .selectFrom("users")
              .select("id")
              .where("name", "!=", ksql<string>`${"c"}`)
          )
          .orderBy("u.id")
      );

    const result = await cross.queryOrThrow(statement);

    expect(result.data).toStrictEqual([
      { id: 1, up: "A", total: 10 },
      { id: 2, up: "B", total: 7 },
    ]);
  });

  it("supports recursive CTEs", async ({ conn }) => {
    const cross = new CrossQuery({ duckdb: conn });
    const statement = cross.queryBuilder
      .with(createSources(createDatasource()))
      .kysely(({ db }) =>
        db
          .withRecursive("tree(id, depth)", (qb) =>
            qb
              .selectFrom("users")
              .select(["id", ksql<number>`0`.as("depth")])
              .where("id", "=", 1)
              .unionAll((qb2) =>
                qb2
                  .selectFrom("users as u")
                  .innerJoin(
                    "tree as t",
                    "u.id" as never,
                    ksql`t.id + 1` as never
                  )
                  .select(["u.id", ksql<number>`t.depth + 1`.as("depth")])
              )
          )
          .selectFrom("tree")
          .selectAll()
          .where("depth", "<", 2)
      );

    const result = await cross.queryOrThrow(statement);

    expect(result.data).toStrictEqual([
      { id: 1, depth: 0 },
      { id: 2, depth: 1 },
    ]);
  });

  it("works with a cached source: a hit is served on the cached table", async ({
    conn,
  }) => {
    const ds = createDatasource();
    const cross = new CrossQuery({ duckdb: conn });
    const statement = cross.queryBuilder
      .with(createSources(ds, { namespace: "pg", ttl: "10m" }))
      .kysely(({ db }) =>
        db.selectFrom("users").select(["id", "name"]).orderBy("id")
      );

    const first = await cross.queryOrThrow(statement);
    const second = await cross.queryOrThrow(statement);

    expect(first.data).toHaveLength(3);
    expect(second.data).toStrictEqual(first.data);
    expect(
      ds.stream.mock.calls.filter(([q]) => q.compile().sql.includes('"user"'))
    ).toHaveLength(1);
    expect(second.meta.getSpansByType("sql")[0]?.sql).toContain(
      "_cache_users_"
    );

    await cross.close();
  });

  it("qualifies the tables with the database and schema of the storage", async ({
    conn,
  }) => {
    await conn.run(
      "ATTACH ':memory:' AS scratch; CREATE SCHEMA scratch.staging;"
    );
    const cross = new CrossQuery({
      duckdb: conn,
      storage: { database: "scratch", schema: "staging" },
    });
    const statement = cross.queryBuilder
      .with(createSources(createDatasource()))
      .kysely(({ db }) =>
        db.selectFrom("users").select("name").orderBy("name")
      );

    const result = await cross.query(statement);

    expect(result.error).toBeUndefined();
    expect(result.data).toStrictEqual([
      { name: "a" },
      { name: "b" },
      { name: "c" },
    ]);
    expect(result.meta.getSpansByType("sql")[0]?.sql).toContain(
      "scratch.staging._mat_users_"
    );
  });

  it("streams the rows", async ({ conn }) => {
    const cross = new CrossQuery({ duckdb: conn });
    const statement = cross.queryBuilder
      .with(createSources(createDatasource()))
      .kysely(({ db }) =>
        db
          .selectFrom("orders")
          .select("total")
          .where("total", ">", 5)
          .orderBy("total")
      );

    const rows: { total: number }[] = [];
    for await (const row of cross.stream(statement)) {
      rows.push(row);
    }

    expect(rows).toStrictEqual([{ total: 7 }, { total: 10 }]);
    await expect(countTables(conn, "_mat_")).resolves.toBe(0);
  });

  describe("exports", () => {
    it("exports a Kysely statement with the QueryExporter", async ({
      conn,
    }) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), "cross-kysely-"));
      try {
        const cross = new CrossQuery({ duckdb: conn });
        const statement = cross.queryBuilder
          .with(createSources(createDatasource()))
          .kysely(({ db }) =>
            db
              .selectFrom("users as u")
              .innerJoin("orders as o", "o.user_id", "u.id")
              .select(["u.name", "o.total"])
              .where("o.total", ">", 5)
              .orderBy("o.total")
          );
        const file = path.join(directory, "totals.csv");

        await new QueryExporter({
          datasource: new DuckdbDatasource({ connection: conn }),
        }).toFile({
          source: statement,
          format: { type: "csv", header: true },
          file,
        });

        await expect(readFile(file, "utf8")).resolves.toBe(
          "name,total\nb,7\na,10\n"
        );
        await expect(countTables(conn, "_mat_")).resolves.toBe(0);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  });

  describe("names", () => {
    it("accepts a column alias named like a source", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const statement = cross.queryBuilder
        .with(createSources(createDatasource()))
        .kysely(({ db }) =>
          db.selectFrom("users").select("name as orders").orderBy("name")
        );

      const result = await cross.queryOrThrow(statement);

      expect(result.data).toStrictEqual([
        { orders: "a" },
        { orders: "b" },
        { orders: "c" },
      ]);
    });

    it("refuses a table alias named like a source", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const statement = cross.queryBuilder
        .with(createSources(createDatasource()))
        .kysely(({ db }) =>
          // `users` is an alias of orders here: it would be rewritten
          db.selectFrom("orders as users").select("users.total")
        );

      const result = await cross.query(statement);

      expect(result.error?.code).toBe("QUERY_FAILED");
      expect(result.error?.message).toContain(
        "alias 'users' has the same name as a source"
      );
      await expect(countTables(conn, "_mat_")).resolves.toBe(0);
    });

    it("refuses a CTE named like a source", async ({ conn }) => {
      const cross = new CrossQuery({ duckdb: conn });
      const statement = cross.queryBuilder
        .with(createSources(createDatasource()))
        .kysely(({ db }) =>
          db
            .with("users" as "big", (qb) =>
              qb.selectFrom("orders").select("total")
            )
            .selectFrom("orders")
            .select("total")
        );

      const result = await cross.query(statement);

      expect(result.error?.message).toContain(
        "CTE 'users' has the same name as a source"
      );
    });
  });

  it("refuses a compiled query whose placeholders don't match its parameters", async ({
    conn,
  }) => {
    const cross = new CrossQuery({ duckdb: conn });
    const statement = cross.queryBuilder
      .with(createSources(createDatasource()))
      .kysely(({ db }) =>
        // a literal inlined in the sql, looking like a placeholder
        db.selectFrom("users").select(ksql<string>`${ksql.lit("$1")}`.as("x"))
      );

    const result = await cross.query(statement);

    expect(result.error?.code).toBe("QUERY_FAILED");
    expect(result.error?.message).toContain("Can't use the compiled query");
  });

  it("reports an error thrown by the callback as QUERY_FAILED and drops the tables", async ({
    conn,
  }) => {
    const cross = new CrossQuery({ duckdb: conn });
    const statement = cross.queryBuilder
      .with(createSources(createDatasource()))
      .kysely(() => {
        throw new Error("boom");
      });

    const result = await cross.query(statement);

    expect(result.error?.message).toBe("boom");
    await expect(countTables(conn, "_mat_")).resolves.toBe(0);
  });
});

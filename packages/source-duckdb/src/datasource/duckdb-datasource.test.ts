// Tests the deprecated QResult.getOrThrow(), kept until removal
/* oxlint-disable typescript/no-deprecated */
import { setTimeout as sleep } from "node:timers/promises";

import { DuckDBTypeId } from "@duckdb/node-api";
import { QColumnModel, type QErrorFactory, type QMeta } from "@flowblade/core";
import {
  configure,
  getConsoleSink,
  type LogRecord,
  reset,
} from "@logtape/logtape";
import { prettyFormatter } from "@logtape/pretty";
import {
  afterEach,
  beforeEach,
  expect,
  expectTypeOf,
  describe,
  vi,
} from "vitest";

import { duckTest as it } from "../../tests/utils/duck-test.ts";
import { DuckdbConnectionManager } from "../connection/duckdb-connection-manager.ts";
import {
  DuckdbDatasource,
  flowbladeLogtapeDuckdbConfig,
  QErrors,
  sql,
  type SqlTag,
} from "../index.ts";
import { rowsOmitProtoKey } from "../internal/rows-omit-proto-key.ts";

describe(DuckdbDatasource, () => {
  it("should not need the connection before the first query", () => {
    // ie: a Next.js build loads the modules without opening the database
    expect(
      () => new DuckdbDatasource({ connection: undefined as never })
    ).not.toThrow();
  });

  describe("query", () => {
    const params = {
      min: 10,
      max: 99,
      name: "test",
      createdAt: "2025-01-22T23:54:41.114Z",
    };

    type Row = { id: number; name: "test"; createdAt: Date };

    const rawSql = sql<Row>`
      WITH products(productId, createdAt)
          AS MATERIALIZED (
               FROM RANGE(1,100) SELECT 
               range::INT,
               TIMESTAMPTZ '2025-01-01 12:30:00.123456789+01:00'
          )
      
      SELECT productId, 
             ${params.name} as name,
             createdAt
             
      FROM products 
      WHERE productId BETWEEN ${params.min}::INTEGER AND ${params.max}::INTEGER
      AND createdAt < ${params.createdAt}::TIMESTAMPTZ
    `;

    it("should return expected data", async ({ ds }) => {
      const result = await ds.query(rawSql);
      const { data, error } = result;

      expect(error).toBeUndefined();
      expect.assert(data);
      expect(data).toHaveLength(90);
      expect(data).toMatchSnapshot();

      expectTypeOf(data).toEqualTypeOf<Row[]>();
    });

    it("should return expected meta", async ({ ds }) => {
      const result = await ds.query(rawSql);
      const { meta } = result;

      expect(meta.getSpans()).toHaveLength(1);
      expect(
        meta.getSpans().map((span) => {
          return {
            ...span,
            timeMs: 0,
            acquireTimeMs: 0,
          };
        })
      ).toMatchSnapshot();
    });
  });

  describe("columns", () => {
    it("should report an iterable column model with the result names and types", async ({
      ds,
    }) => {
      const { meta } = await ds.query(
        sql`SELECT 1::INTEGER AS id, 'a' AS name, 1.5::DECIMAL(10,2) AS price, [1, 2]::INTEGER[] AS tags`
      );

      expect(meta.columnModel).toBeInstanceOf(QColumnModel);
      expect(
        [...meta.columnModel!].map(({ id, source }) => {
          return {
            name: id,
            type: source?.sqlType,
            typeId: source?.typeId,
          };
        })
      ).toStrictEqual([
        { name: "id", type: "INTEGER", typeId: DuckDBTypeId.INTEGER },
        { name: "name", type: "VARCHAR", typeId: DuckDBTypeId.VARCHAR },
        { name: "price", type: "DECIMAL(10,2)", typeId: DuckDBTypeId.DECIMAL },
        { name: "tags", type: "INTEGER[]", typeId: DuckDBTypeId.LIST },
      ]);
      expect(meta.columnModel?.pick(["name"]).ids()).toStrictEqual(["name"]);
    });

    it("should report the columns of a query without rows", async ({ ds }) => {
      const { data, meta } = await ds.query(
        sql`SELECT 1::BIGINT AS id WHERE false`
      );

      expect(data).toStrictEqual([]);
      expect(meta.columnModel?.ids()).toStrictEqual(["id"]);
      expect(meta.columnModel?.getColumn("id")?.source).toStrictEqual({
        sqlType: "BIGINT",
        typeId: DuckDBTypeId.BIGINT,
      });
    });

    it("should use the surviving row keys and type for colliding columns", async ({
      ds,
    }) => {
      const { data, meta } = await ds.query(
        sql`SELECT 1::INTEGER AS a, 'overwritten' AS a, 3.5::DOUBLE AS "a:1"`
      );
      const names = meta.columnModel?.ids();
      const row = data?.[0] as Record<string, unknown> | undefined;

      expect(Object.keys(data?.[0] ?? {})).toStrictEqual(names);
      expect(names).toStrictEqual(["a", "a:1"]);
      expect(row?.["a:1"]).toBe(3.5);
      expect(meta.columnModel?.getColumn("a:1")?.type).toStrictEqual({
        kind: "number",
        nonFinite: "string",
      });
    });

    it("should match the model to the rows for a __proto__ column", async ({
      ds,
    }) => {
      const { data, meta } = await ds.query(
        sql`SELECT 1::INTEGER AS "__proto__", 2::INTEGER AS id`
      );

      // the model always matches the row
      const keys = Object.keys(data?.[0] ?? {});

      expect(keys).toStrictEqual(
        rowsOmitProtoKey ? ["id"] : ["__proto__", "id"]
      );
      expect(meta.columnModel?.ids()).toStrictEqual(keys);
    });

    it("should preserve DuckDB type aliases in source metadata", async ({
      ds,
    }) => {
      const { meta } = await ds.query(sql`SELECT '{"id": 1}'::JSON AS payload`);

      expect(meta.columnModel?.getColumn("payload")).toMatchObject({
        type: { kind: "json" },
        source: { sqlType: "JSON" },
      });
    });

    it("should match the model of an empty result for a __proto__ column", async ({
      ds,
    }) => {
      const { data, meta } = await ds.query(
        sql`SELECT 1::INTEGER AS "__proto__" WHERE false`
      );

      expect(data).toStrictEqual([]);
      expect(meta.columnModel?.ids()).toStrictEqual(
        rowsOmitProtoKey ? [] : ["__proto__"]
      );
    });

    it("should not provide a column model for a failed query", async ({
      ds,
    }) => {
      const { meta } = await ds.query(sql`SELECT * FROM nope`);

      expect(meta.columnModel).toBeUndefined();
    });

    it("should report the columns of a table with all kinds of types, as DESCRIBE does", async ({
      ds,
    }) => {
      const schema = [
        ["c_boolean", "BOOLEAN"],
        ["c_tinyint", "TINYINT"],
        ["c_smallint", "SMALLINT"],
        ["c_integer", "INTEGER"],
        ["c_bigint", "BIGINT"],
        ["c_hugeint", "HUGEINT"],
        ["c_utinyint", "UTINYINT"],
        ["c_ubigint", "UBIGINT"],
        ["c_float", "FLOAT"],
        ["c_double", "DOUBLE"],
        ["c_decimal", "DECIMAL(18,3)"],
        ["c_varchar", "VARCHAR"],
        ["c_blob", "BLOB"],
        ["c_date", "DATE"],
        ["c_time", "TIME"],
        ["c_timestamp", "TIMESTAMP"],
        ["c_timestamptz", "TIMESTAMP WITH TIME ZONE"],
        ["c_interval", "INTERVAL"],
        ["c_uuid", "UUID"],
        ["c_enum", "ENUM('a', 'b')"],
        ["c_list", "INTEGER[]"],
        ["c_array", "INTEGER[3]"],
        ["c_struct", "STRUCT(x INTEGER, y VARCHAR)"],
        ["c_map", "MAP(VARCHAR, INTEGER)"],
        ["c_union", "UNION(num INTEGER, str VARCHAR)"],
        ["c_nested", "STRUCT(items STRUCT(id INTEGER)[])[]"],
      ] as const;
      const connection = ds.getConnection();
      await connection.run(
        `CREATE TABLE all_types (${schema.map(([name, type]) => `${name} ${type}`).join(", ")})`
      );

      const result = await ds.query(sql`SELECT * FROM all_types`);
      const { data, error, meta } = result;

      expect(error).toBeUndefined();
      expect(data).toStrictEqual([]);

      const columns = meta.columnModel?.columns ?? [];

      // same names, in order
      expect(columns.map((c) => c.id)).toStrictEqual(
        schema.map(([name]) => name)
      );

      // same types as the ones DuckDB describes: the driver always quotes the
      // field names of the nested types (STRUCT("x" INTEGER)), DESCRIBE only
      // when needed (STRUCT(x INTEGER)), both are equivalent
      const unquote = (type: string) => type.replaceAll(/"(\w+)"/g, "$1");
      const described = await connection.runAndReadAll("DESCRIBE all_types");

      expect(
        columns.map((c) => {
          return { name: c.id, type: unquote(c.source?.sqlType ?? "") };
        })
      ).toStrictEqual(
        described.getRowObjectsJson().map((row) => {
          return {
            name: row.column_name,
            type: row.column_type,
          };
        })
      );
      // and the nested ones keep their structure
      expect(columns.find((c) => c.id === "c_struct")?.source?.sqlType).toBe(
        'STRUCT("x" INTEGER, "y" VARCHAR)'
      );

      // the DuckDB type id of the column
      const typeIds = Object.fromEntries(
        columns.map((c) => [c.id, c.source?.typeId])
      );

      expect(typeIds).toMatchObject({
        c_boolean: DuckDBTypeId.BOOLEAN,
        c_integer: DuckDBTypeId.INTEGER,
        c_bigint: DuckDBTypeId.BIGINT,
        c_hugeint: DuckDBTypeId.HUGEINT,
        c_decimal: DuckDBTypeId.DECIMAL,
        c_varchar: DuckDBTypeId.VARCHAR,
        c_timestamptz: DuckDBTypeId.TIMESTAMP_TZ,
        c_uuid: DuckDBTypeId.UUID,
        c_enum: DuckDBTypeId.ENUM,
        c_list: DuckDBTypeId.LIST,
        c_array: DuckDBTypeId.ARRAY,
        c_struct: DuckDBTypeId.STRUCT,
        c_map: DuckDBTypeId.MAP,
        c_union: DuckDBTypeId.UNION,
      });
      expect(columns.every((c) => Number.isInteger(c.source?.typeId))).toBe(
        true
      );
      expect(columns.every((column) => column.nullable === undefined)).toBe(
        true
      );

      // the meta stays serializable
      const jsonifiable = result.toJsonifiable();

      expect(structuredClone(jsonifiable)).toStrictEqual(jsonifiable);
      // the JSON round trip is the point, not a deep clone
      // oxlint-disable-next-line unicorn/prefer-structured-clone
      expect(JSON.parse(JSON.stringify(jsonifiable))).toStrictEqual(
        jsonifiable
      );
    });

    describe("includeColumns", () => {
      const query = sql`SELECT 1::INTEGER AS id`;
      const columnModel = (meta: QMeta) => meta.columnModel;

      it("should skip the column model when disabled per query", async ({
        ds,
      }) => {
        const { meta } = await ds.query(query, { includeColumns: false });

        expect(columnModel(meta)).toBeUndefined();

        const { meta: metaOrThrow } = await ds.queryOrThrow(query, {
          includeColumns: false,
        });

        expect(columnModel(metaOrThrow)).toBeUndefined();

        const { meta: metaOne } = await ds.queryOne(query, {
          includeColumns: false,
        });

        expect(columnModel(metaOne)).toBeUndefined();
      });

      it("should skip the columns when disabled in the default options", async ({
        ds,
      }) => {
        const noColumnsDs = new DuckdbDatasource({
          connection: ds.getConnection(),
          defaultOptions: { query: { includeColumns: false } },
        });
        const byDefault = await noColumnsDs.query(query);

        expect(columnModel(byDefault.meta)).toBeUndefined();

        // the query option wins over the default
        const byOption = await noColumnsDs.query(query, {
          includeColumns: true,
        });

        expect(
          byOption.meta.columnModel?.getColumn("id")?.source
        ).toStrictEqual({
          sqlType: "INTEGER",
          typeId: DuckDBTypeId.INTEGER,
        });

        // and the datasource of a transaction inherits the default
        const { meta } = await noColumnsDs.transactionOrThrow(async (tx) => {
          await tx.queryOrThrow(query);
          await Array.fromAsync(tx.stream(query));
        });

        expect(
          meta.getSpansByType("sql").map((span) => span.columns)
        ).toStrictEqual([undefined, undefined]);
        expect(meta.columnModel).toBeUndefined();
      });

      it("should not create a column model for a stream", async ({ ds }) => {
        const { meta } = await ds.transactionOrThrow(async (tx) => {
          await Array.fromAsync(tx.stream(query));
        });

        expect(meta.columnModel).toBeUndefined();
        expect(meta.getSpansByType("sql")[0]?.columns).toBeUndefined();
      });

      it("should not infer transaction result columns from a streamed query", async ({
        ds,
      }) => {
        const { data, meta } = await ds.transactionOrThrow(async (tx) => {
          await Array.fromAsync(tx.stream(sql`SELECT 1::INTEGER AS id`));
          return "done";
        });

        expect(data).toBe("done");
        expect(meta.getSpansByType("sql")[0]?.columns).toBeUndefined();
        expect(meta.columnModel).toBeUndefined();
      });

      it("should keep a query model on its result, not transaction metadata", async ({
        ds,
      }) => {
        const { data, meta } = await ds.transactionOrThrow(async (tx) => {
          const result = await tx.queryOrThrow(query);
          return {
            ids: result.meta.columnModel?.ids(),
            model: result.meta.columnModel,
          };
        });

        expect(data.ids).toStrictEqual(["id"]);
        expect(data.model).toBeInstanceOf(QColumnModel);
        expect(meta.columnModel).toBeUndefined();
      });
    });
  });

  describe("getColumnModel", () => {
    it("should describe the columns of a query", async ({ ds }) => {
      const model = await ds.getColumnModel(
        sql`SELECT 1::INTEGER AS id, 'a' AS name, [1.5]::DOUBLE[] AS scores`
      );

      expect(model.ids()).toStrictEqual(["id", "name", "scores"]);
      expect(model.getColumn("id")?.type).toStrictEqual({
        kind: "number",
        integer: true,
      });
      expect(model.getColumn("name")?.source).toStrictEqual({
        sqlType: "VARCHAR",
        typeId: DuckDBTypeId.VARCHAR,
      });
      expect(model.getColumn("scores")?.type).toStrictEqual({
        kind: "array",
        item: { kind: "number", nonFinite: "string" },
      });
      // an expression is nullable
      expect(model.columns.map((c) => c.nullable)).toStrictEqual([
        true,
        true,
        true,
      ]);
    });

    describe("nullable", () => {
      const createTables = async (ds: DuckdbDatasource) => {
        await ds
          .getConnection()
          .run(
            "CREATE TABLE product (id BIGINT NOT NULL, name VARCHAR NOT NULL, note VARCHAR)"
          );
      };
      const nullableOf = (model: QColumnModel) =>
        Object.fromEntries(model.columns.map((c) => [c.id, c.nullable]));

      it("should keep positive nullability and leave NOT NULL unknown", async ({
        ds,
      }) => {
        await createTables(ds);
        const model = await ds.getColumnModel(
          sql`SELECT id, name, note, id + 1 AS next FROM product`
        );

        expect(nullableOf(model)).toStrictEqual({
          id: undefined,
          name: undefined,
          note: true,
          next: true,
        });
      });

      it("should use the values bound by the query", async ({ ds }) => {
        await createTables(ds);
        const model = await ds.getColumnModel(
          sql`SELECT id, note FROM product WHERE id = ${1}::BIGINT`
        );

        expect(nullableOf(model)).toStrictEqual({
          id: undefined,
          note: true,
        });
      });

      it("should match the columns by position for duplicate names", async ({
        ds,
      }) => {
        await createTables(ds);
        const model = await ds.getColumnModel(
          sql`SELECT id AS a, note AS a FROM product`
        );

        expect(model.columns.map((c) => [c.id, c.nullable])).toStrictEqual([
          ["a", undefined],
          ["a:1", true],
        ]);
      });

      it("should report every column nullable with an outer join", async ({
        ds,
      }) => {
        await createTables(ds);
        // DESCRIBE reports b.name as NOT NULL, but the left join makes it null
        const model = await ds.getColumnModel(
          sql`SELECT a.id, b.name FROM product a LEFT JOIN product b ON a.id = b.id + 1`
        );

        expect(nullableOf(model)).toStrictEqual({ id: true, name: true });

        // an inner join keeps the NOT NULL columns
        const inner = await ds.getColumnModel(
          sql`SELECT a.id, b.name FROM product a JOIN product b ON a.id = b.id + 1`
        );

        expect(nullableOf(inner)).toStrictEqual({
          id: undefined,
          name: undefined,
        });
      });

      it("should detect outer joins separated by comments", async ({ ds }) => {
        await createTables(ds);
        const model = await ds.getColumnModel(
          sql`SELECT a.id, b.name FROM product a LEFT /* comment */ JOIN product b ON a.id = b.id + 1`
        );

        expect(nullableOf(model)).toStrictEqual({ id: true, name: true });
      });

      it("should not treat join text in a literal as an outer join", async ({
        ds,
      }) => {
        await createTables(ds);
        const model = await ds.getColumnModel(
          sql`SELECT id, 'LEFT JOIN' AS phrase FROM product`
        );

        expect(nullableOf(model)).toStrictEqual({
          id: undefined,
          phrase: true,
        });
      });

      it("should leave NOT NULL unknown when a view hides an outer join", async ({
        ds,
      }) => {
        await createTables(ds);
        await ds
          .getConnection()
          .run(
            "CREATE VIEW joined_products AS SELECT a.id, b.name FROM product a LEFT JOIN product b ON a.id = b.id + 1"
          );
        const model = await ds.getColumnModel(
          sql`SELECT id, name FROM joined_products`
        );

        expect(Object.values(nullableOf(model))).not.toContain(false);
      });

      it("should leave nullable unset with includeNullable: false", async ({
        ds,
      }) => {
        await createTables(ds);
        const model = await ds.getColumnModel(sql`SELECT id FROM product`, {
          includeNullable: false,
        });

        expect(model.getColumn("id")?.nullable).toBeUndefined();
      });

      it("should leave nullable unset when the statement isn't a query", async ({
        ds,
      }) => {
        await createTables(ds);
        const model = await ds.getColumnModel(
          sql`INSERT INTO product VALUES (1, 'a', NULL) RETURNING id`
        );

        expect(model.ids()).toStrictEqual(["id"]);
        expect(model.getColumn("id")?.nullable).toBeUndefined();

        // not executed
        const count = await ds.queryOneOrThrow(
          sql<{ n: number }>`SELECT count(*)::INTEGER AS n FROM product`
        );

        expect(count.data.n).toBe(0);
      });

      it("should report the nullability in a transaction", async ({ ds }) => {
        await createTables(ds);
        const { data } = await ds.transactionOrThrow((tx) =>
          tx.getColumnModel(sql`SELECT id, note FROM product`)
        );

        expect(nullableOf(data)).toStrictEqual({ id: undefined, note: true });
      });
    });

    it("should report how the dates and bigints are delivered", async ({
      ds,
    }) => {
      const query = sql`SELECT 1::BIGINT AS id, TIMESTAMP '2025-01-02 10:11:12' AS at, [DATE '2025-01-02'] AS days`;
      const model = await ds.getColumnModel(query);

      expect(model.getColumn("at")?.type).toStrictEqual({
        kind: "datetime",
        as: "string",
        format: "duckdb",
      });
      expect(model.getJsType("id")).toBe("string");

      // what is delivered matches the model
      const row = await ds.queryOneOrThrow(
        sql<{
          id: unknown;
          at: unknown;
        }>`SELECT 1::BIGINT AS id, TIMESTAMP '2025-01-02 10:11:12' AS at`
      );

      expect(row.data.at).toBeTypeOf("string");
      expect(row.data.id).toBeTypeOf("string");

      // after a mapping of the values
      const mapped = model.withRepresentations({
        datetime: "date",
        date: "date",
        bigint: "bigint",
      });

      expect(mapped.getJsType("at")).toBe("date");
      expect(mapped.getJsType("id")).toBe("bigint");
      expect(mapped.getColumn("days")?.type).toStrictEqual({
        kind: "array",
        item: { kind: "date", as: "date" },
      });
    });

    it("should resolve the type of a bound parameter used as a column", async ({
      ds,
    }) => {
      // the prepared statement can't tell the type before the binding
      const model = await ds.getColumnModel(
        sql`SELECT ${42} AS id, ${"a"} AS name;`
      );

      expect(model.columns.map((c) => [c.id, c.type.kind])).toStrictEqual([
        ["id", "number"],
        ["name", "string"],
      ]);
      expect(model.getColumn("id")?.nullable).toBe(true);
    });

    it("should resolve a bound parameter in a query ending with a comment", async ({
      ds,
    }) => {
      const model = await ds.getColumnModel({
        text: "SELECT ? AS id -- a comment",
        values: [42],
      });

      expect(model.ids()).toStrictEqual(["id"]);
      expect(model.getColumn("id")?.type.kind).toBe("number");
    });

    it("should resolve a bound parameter in a query with a terminator before a comment", async ({
      ds,
    }) => {
      const model = await ds.getColumnModel({
        text: "SELECT ? AS id; -- a comment",
        values: [42],
      });

      expect(model.ids()).toStrictEqual(["id"]);
    });

    it.for([true, false])(
      "should run DESCRIBE once in the fallback (includeNullable: %s)",
      async (includeNullable, { ds }) => {
        const connection = ds.getConnection();
        const run = vi.spyOn(connection, "runAndReadAll");
        const model = await ds.getColumnModel(sql`SELECT ${42} AS id`, {
          includeNullable,
        });
        const describes = run.mock.calls.filter(([text]) =>
          text.startsWith("DESCRIBE")
        );

        // the names come from it: never a second one for the nullability
        expect(describes).toHaveLength(1);
        expect(model.getColumn("id")?.nullable).toBe(
          includeNullable ? true : undefined
        );
      }
    );

    it("should keep the names of the query when a bound parameter needs the fallback", async ({
      ds,
    }) => {
      const query = sql<{ a: unknown }>`SELECT ${42} AS a, 'x' AS a`;
      const model = await ds.getColumnModel(query);
      const { data } = await ds.queryOneOrThrow(query);

      // the same names as the row keys, not the "a_1" of a subquery
      expect(model.ids()).toStrictEqual(Object.keys(data));
      expect(model.ids()).toStrictEqual(["a", "a:1"]);
    });

    it("should not commit a transaction when a column model not awaited fails", async ({
      ds,
    }) => {
      await ds.getConnection().run("CREATE TABLE t (id INTEGER)");
      const result = await ds.transaction(async (tx) => {
        await tx.queryOrThrow(sql`INSERT INTO t VALUES (1)`);
        // not awaited
        tx.getColumnModel(sql`SELECT * FROM nope`).catch(() => undefined);
        return "done";
      });

      expect(result.error?.code).toBe("TRANSACTION_FAILED");

      const count = await ds.queryOneOrThrow(
        sql<{ n: number }>`SELECT count(*)::INTEGER AS n FROM t`
      );

      expect(count.data.n).toBe(0);
    });

    it("should not run the query", async ({ ds }) => {
      // fails when executed, only prepared here
      const query = sql`SELECT error('boom')::VARCHAR AS c`;
      const executed = await ds.query(query);

      expect(executed.error?.code).toBe("QUERY_FAILED");

      const model = await ds.getColumnModel(query);

      expect(model.ids()).toStrictEqual(["c"]);
    });

    it("should describe the columns of a table query", async ({ ds }) => {
      await ds
        .getConnection()
        .run("CREATE TABLE product (id BIGINT NOT NULL, name VARCHAR)");
      const model = await ds.getColumnModel(
        sql`SELECT id, name FROM product WHERE id = ${1}::BIGINT`
      );

      expect(model.columns.map((c) => [c.id, c.type.kind])).toStrictEqual([
        ["id", "bigint"],
        ["name", "string"],
      ]);
    });

    it("should be refined with the model overrides", async ({ ds }) => {
      const described = await ds.getColumnModel(sql`SELECT 1 AS id`);
      const model = described.with({
        id: { display: { label: "Identifier", hidden: true } },
      });

      expect(model.getColumn("id")).toMatchObject({
        display: { label: "Identifier", hidden: true },
      });
    });

    it("should throw a QueryFailed error when the query is invalid", async ({
      ds,
    }) => {
      const error = await ds
        .getColumnModel(sql`SELECT * FROM nope`)
        .catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.QueryFailed);
      expect((error as Error).message).toContain("nope");
    });

    it("should not return a model with a column named as a generated one", async ({
      ds,
    }) => {
      const model = await ds.getColumnModel(
        sql`SELECT 1 AS a, 2 AS "a:1", 3 AS a`
      );

      expect(model.ids()).toStrictEqual(["a", "a:1", "a:2"]);
    });

    it.for([true, false])(
      "should throw Aborted when aborted while describing (includeNullable: %s)",
      async (includeNullable, { ds }) => {
        const controller = new AbortController();
        const pending = ds.getColumnModel(sql`SELECT 1 AS id`, {
          signal: controller.signal,
          includeNullable,
        });
        controller.abort(new Error("stop"));

        await expect(pending).rejects.toBeInstanceOf(QErrors.Aborted);
      }
    );

    it("should throw an Aborted error when the signal is aborted", async ({
      ds,
    }) => {
      const reason = new Error("stop");
      const error = await ds
        .getColumnModel(sql`SELECT 1 AS id`, {
          signal: AbortSignal.abort(reason),
        })
        .catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(QErrors.Aborted);
      expect((error as Error).cause).toBe(reason);
    });

    it("should wait for a running transaction, and work in one", async ({
      ds,
    }) => {
      const events: string[] = [];
      const transaction = ds.transactionOrThrow(async (tx) => {
        const inside = await tx.getColumnModel(sql`SELECT 1 AS id`);

        expect(inside.ids()).toStrictEqual(["id"]);

        await sleep(50);
        events.push("transaction ended");
      });
      // recorded when it resolves, so an early resolution is seen
      const outside = (async () => {
        const described = await ds.getColumnModel(sql`SELECT 2 AS other`);
        events.push("outside described");
        return described;
      })();
      await transaction;
      const model = await outside;

      expect(model.ids()).toStrictEqual(["other"]);
      expect(events).toStrictEqual(["transaction ended", "outside described"]);
    });
  });

  describe("identifiers and helpers of the sql tag", () => {
    it("should write numbers where a parameter is refused", async ({ ds }) => {
      const { data } = await ds.queryOrThrow(sql`
        SELECT
          (1.239::DECIMAL(${sql.number(10)}, ${sql.number(2)}))::VARCHAR AS price,
          (5 -${sql.number(-3)})::INTEGER AS total
        FROM range(10) USING SAMPLE ${sql.number(1)} ROWS
      `);

      expect(data).toStrictEqual([{ price: "1.24", total: 8 }]);
    });

    it("should match a text literally with like", async ({ ds }) => {
      type LikeOptions = Parameters<typeof sql.like>[0];
      const select = async (query: SqlTag<unknown[]>) => {
        const { data } = await ds.queryOrThrow(query);
        return (data as { name: string }[]).map(({ name }) => name);
      };
      const names = [
        "Ada",
        "ADA",
        "50%",
        "500",
        "a_b",
        "aXb",
        "a!b",
        "a!%b",
        "back\\slash",
        "back\\%",
        "",
      ];
      const texts = [
        "Ada",
        "ada",
        "50%",
        "_",
        "a_b",
        "!",
        "!%",
        "\\",
        "\\%",
        "%",
        "",
      ];
      const matchers = [
        ["contains", (name: string, text: string) => name.includes(text)],
        ["startsWith", (name: string, text: string) => name.startsWith(text)],
        ["endsWith", (name: string, text: string) => name.endsWith(text)],
      ] as const;
      const actual: Record<string, unknown> = {};
      const expected: Record<string, unknown> = {};
      for (const text of texts) {
        for (const [method, matches] of matchers) {
          for (const ignoreCase of [false, true]) {
            const key = `${method} ${text} ${ignoreCase}`;
            const normalize = (value: string) =>
              ignoreCase ? value.toLowerCase() : value;
            const like = sql.like({
              [method]: text,
              ignoreCase,
            } as unknown as LikeOptions);
            actual[key] = await select(
              sql`SELECT name FROM (VALUES ${sql.bulk(names.map((name) => [name]))}) AS t(name) WHERE name ${like}`
            );
            expected[key] = names.filter((name) =>
              matches(normalize(name), normalize(text))
            );
          }
        }
      }

      expect(actual).toStrictEqual(expected);
    });

    it("should run them with query, stream and getColumnModel", async ({
      ds,
    }) => {
      const table = sql.identifier("main", 'helpers "table"');
      const rows = [
        { id: 1, "first name": "Ada" },
        { id: 2, "first name": "Alan" },
        { id: 3, "first name": "Grace" },
      ];
      await ds.queryOrThrow(
        sql`CREATE TEMP TABLE helpers_source AS SELECT 1 AS id, '' AS "first name" LIMIT 0`
      );
      await ds.queryOrThrow(
        sql`CREATE OR REPLACE TABLE ${table} AS FROM helpers_source`
      );
      await ds.queryOrThrow(
        sql`INSERT INTO ${table} ${sql.insert(rows, ["id", "first name"])}`
      );
      await ds.queryOrThrow(
        sql`UPDATE ${table} SET ${sql.set({ "first name": "Alan T." }, ["first name"])} WHERE id = ${2}`
      );
      const query = sql<{ id: number; "first name": string }>`
        SELECT * FROM ${table}
        WHERE ${sql.and([sql`id > ${1}`, false])} ORDER BY id`;
      const expected = [
        { id: 2, "first name": "Alan T." },
        { id: 3, "first name": "Grace" },
      ];

      const { data, meta } = await ds.queryOrThrow(query);
      const streamed: unknown[] = [];
      for await (const row of ds.stream(query)) {
        streamed.push(row);
      }
      const columnModel = await ds.getColumnModel(query);
      await ds.queryOrThrow(sql`DROP TABLE ${table}`);

      expect(data).toStrictEqual(expected);
      expect(streamed).toStrictEqual(expected);
      expect(columnModel.ids()).toStrictEqual(["id", "first name"]);
      expect(meta.getSpansByType("sql")[0]?.sql).toContain(
        'FROM "main"."helpers ""table"""'
      );
    });
  });

  describe("queryOrThrow", () => {
    it("should not throw when the query is ok", async ({ ds }) => {
      const rawSql = sql<{ ok: number }>`SELECT 1 as ok`;
      const { data } = await ds.queryOrThrow(rawSql);

      expect(data).toStrictEqual([{ ok: 1 }]);
    });

    it("should throw when the query couldn't be executed", async ({ ds }) => {
      const rawSql = sql<{ ok: number }>`SELECT FRM 1`;

      await expect(
        ds.queryOrThrow(rawSql, {
          name: "nok query",
        })
      ).rejects.toThrow(
        'Query failed: Failed to extract statements: Parser Error: syntax error at or near "1"'
      );
    });
  });

  describe("queryOne", () => {
    type Row = { id: number };

    it("should return the row when exactly one matches", async ({ ds }) => {
      const { data, error } = await ds.queryOne(
        sql<Row>`SELECT range::INTEGER as id FROM range(1, 10) WHERE id = ${5}::INTEGER`
      );

      expect(error).toBeUndefined();
      expect(data).toStrictEqual({ id: 5 });

      expectTypeOf(data).toEqualTypeOf<Row | null | undefined>();
    });

    it("should return null when no row matches", async ({ ds }) => {
      const result = await ds.queryOne(
        sql<Row>`SELECT range::INTEGER as id FROM range(1, 10) WHERE id = ${50}::INTEGER`
      );
      if (result.error) {
        throw new Error("Should not fail");
      }

      expect(result.data).toBeNull();

      expectTypeOf(result.data).toEqualTypeOf<Row | null>();
    });

    it("should map the row", async ({ ds }) => {
      const result = await ds.queryOne(
        sql<Row>`SELECT range::INTEGER as id FROM range(1, 10) WHERE id = ${5}::INTEGER`
      );
      const { data } = result.map((row) => {
        return { key: `key-${row.id}` };
      });

      expect(data).toStrictEqual({ key: "key-5" });
    });

    it("should return a TOO_MANY_RESULTS error when more than one row matches", async ({
      ds,
    }) => {
      const { error } = await ds.queryOne(
        sql<Row>`SELECT range::INTEGER as id FROM range(1, 10)`
      );

      expect(error).toMatchObject({
        message: "Expected exactly one row, received 9",
        code: "TOO_MANY_RESULTS",
      });
      expect(error?.cause).toBeInstanceOf(QErrors.TooManyResults);
    });

    it("should return the query error when the query fails", async ({ ds }) => {
      const { error } = await ds.queryOne(sql<Row>`SELECT FRM 1`);

      expect(error?.code).toBe("QUERY_FAILED");
      expect(error?.message).toContain("Parser Error");
    });
  });

  describe("queryOneOrThrow", () => {
    type Row = { id: number };

    it("should return the row when exactly one matches", async ({ ds }) => {
      const { data, meta } = await ds.queryOneOrThrow(
        sql<Row>`SELECT range::INTEGER as id FROM range(1, 10) WHERE id = ${5}::INTEGER`
      );

      expect(data).toStrictEqual({ id: 5 });
      expect(meta.getSpans()).toHaveLength(1);

      expectTypeOf(data).toEqualTypeOf<Row>();
    });

    it("should throw when no row matches", async ({ ds }) => {
      await expect(
        ds.queryOneOrThrow(
          sql<Row>`SELECT range::INTEGER as id FROM range(1, 10) WHERE id = ${50}::INTEGER`
        )
      ).rejects.toThrow(
        expect.objectContaining({
          name: "QNoResultError",
          message: "Expected exactly one row, received none",
          code: "NO_RESULT",
        })
      );
    });

    it("should throw when more than one row matches", async ({ ds }) => {
      await expect(
        ds.queryOneOrThrow(
          sql<Row>`SELECT range::INTEGER as id FROM range(1, 10)`
        )
      ).rejects.toThrow(
        expect.objectContaining({
          name: "QTooManyResultsError",
          message: "Expected exactly one row, received 9",
          code: "TOO_MANY_RESULTS",
          rowCount: 9,
        })
      );
    });

    it("should throw with the duckdb error as cause when the query fails", async ({
      ds,
    }) => {
      await expect(ds.queryOneOrThrow(sql<Row>`SELECT FRM 1`)).rejects.toThrow(
        expect.objectContaining({ cause: expect.any(Error) })
      );
    });
  });

  describe("queryOneOrThrow defaultValue", () => {
    type Row = { id: number };
    const noRow = sql<Row>`SELECT range::INTEGER as id FROM range(1, 10) WHERE id = ${50}::INTEGER`;

    it("should return the default value when no row matches", async ({
      ds,
    }) => {
      const defaultRow = { id: 0, isDefault: true };
      const { data, meta } = await ds.queryOneOrThrow(noRow, {
        defaultValue: defaultRow,
      });

      expect(data).toBe(defaultRow);
      expect(meta.getSpans()).toHaveLength(1);
      expect(meta.columnModel).toBeUndefined();

      expectTypeOf(data).toEqualTypeOf<
        Row | { id: number; isDefault: boolean }
      >();
    });

    it("should accept null as default value", async ({ ds }) => {
      const { data, meta } = await ds.queryOneOrThrow(noRow, {
        defaultValue: null,
      });

      expect(data).toBeNull();
      expect(meta.columnModel).toBeUndefined();

      expectTypeOf(data).toEqualTypeOf<Row | null>();
    });

    it("should still throw when more than one row matches", async ({ ds }) => {
      await expect(
        ds.queryOneOrThrow(
          sql<Row>`SELECT range::INTEGER as id FROM range(1, 10)`,
          { defaultValue: null }
        )
      ).rejects.toBeInstanceOf(QErrors.TooManyResults);
    });
  });

  describe("defaultOptions.queryOneOrThrow", () => {
    type Row = { id: number };
    const noRow = sql<Row>`SELECT range::INTEGER as id FROM range(1, 10) WHERE id = ${50}::INTEGER`;
    const manyRows = sql<Row>`SELECT range::INTEGER as id FROM range(1, 10)`;

    it("should throw the datasource default errors", async ({ ds }) => {
      const customDs = new DuckdbDatasource({
        connection: ds.getConnection(),
        defaultOptions: {
          queryOneOrThrow: {
            onNoResult: ({ error }) =>
              new Error("default not found", { cause: error }),
            onTooManyResults: ({ rowCount }) =>
              new Error(`default got ${rowCount}`),
          },
        },
      });

      await expect(customDs.queryOneOrThrow(noRow)).rejects.toThrow(
        expect.objectContaining({
          message: "default not found",
          cause: expect.objectContaining({ code: "NO_RESULT" }),
        })
      );
      await expect(customDs.queryOneOrThrow(manyRows)).rejects.toThrow(
        "default got 9"
      );

      // Not used by queryOne(), which never throws
      const { error } = await customDs.queryOne(manyRows);

      expect(error?.code).toBe("TOO_MANY_RESULTS");
      // Overridden per query
      await expect(
        customDs.queryOneOrThrow(noRow, {
          onNoResult: () => new Error("query not found"),
        })
      ).rejects.toThrow("query not found");
    });
  });

  describe("onError", () => {
    const invalid = sql`SELECT FRM 1`;

    it("should throw the onError error on query failure", async ({ ds }) => {
      const onError = vi.fn<QErrorFactory>(
        ({ error }) => new Error("custom", { cause: error })
      );
      const expected = expect.objectContaining({
        message: "custom",
        cause: expect.any(QErrors.QueryFailed),
      });

      await expect(ds.queryOrThrow(invalid, { onError })).rejects.toThrow(
        expected
      );
      await expect(ds.queryOneOrThrow(invalid, { onError })).rejects.toThrow(
        expected
      );
      expect(onError).toHaveBeenCalledTimes(2);
    });

    it("should use the datasource defaults of the named method only", async ({
      ds,
    }) => {
      const customDs = new DuckdbDatasource({
        connection: ds.getConnection(),
        defaultOptions: {
          queryOrThrow: { onError: () => new Error("queryOrThrow default") },
          queryOneOrThrow: {
            onError: () => new Error("queryOneOrThrow default"),
          },
        },
      });

      await expect(customDs.queryOrThrow(invalid)).rejects.toThrow(
        "queryOrThrow default"
      );
      await expect(customDs.queryOneOrThrow(invalid)).rejects.toThrow(
        "queryOneOrThrow default"
      );
      await expect(
        customDs.queryOrThrow(invalid, { onError: () => new Error("option") })
      ).rejects.toThrow("option");
    });
  });

  describe("Error cause", () => {
    it("should keep the duckdb error as the error cause", async ({ ds }) => {
      const result = await ds.query(sql`SELECT FRM 1`);

      expect(result.error).toStrictEqual({
        message: expect.stringContaining("Parser Error"),
        code: "QUERY_FAILED",
        cause: expect.any(Error),
      });
      // Never serialized
      expect(result.toJsonifiable().error).toStrictEqual({
        message: result.error?.message,
        code: "QUERY_FAILED",
      });
    });

    it("should throw with the duckdb error as cause in queryOrThrow", async ({
      ds,
    }) => {
      const result = await ds.query(sql`SELECT FRM 1`);

      await expect(ds.queryOrThrow(sql`SELECT FRM 1`)).rejects.toThrow(
        expect.objectContaining({ cause: result.error?.cause })
      );
      await expect(ds.queryOrThrow(sql`SELECT FRM 1`)).rejects.toThrow(
        QErrors.QueryFailed
      );
      await expect(ds.queryOneOrThrow(sql`SELECT FRM 1`)).rejects.toThrow(
        expect.objectContaining({
          message: expect.stringMatching(/^Query failed: .*Parser Error/),
          statusCode: 500,
        })
      );
      await expect(
        Array.fromAsync(ds.stream(sql`SELECT FRM 1`))
      ).rejects.toThrow(QErrors.QueryFailed);
    });
  });

  describe("Abort signal", () => {
    it("should interrupt an in-flight query", async ({ ds }) => {
      const start = Date.now();
      const result = await ds.query(
        sql`SELECT count(*) FROM range(100000000000) t1`,
        { signal: AbortSignal.timeout(100) }
      );

      expect(result.error?.message).toMatch(/Interrupted/);
      expect(result.error?.code).toBe("ABORTED");
      expect(result.error?.cause).toMatchObject({ name: "TimeoutError" });
      expect(() => result.getOrThrow()).toThrow(QErrors.Aborted);
      expect(() => result.getOrThrow()).toThrow(
        expect.objectContaining({ statusCode: 504 })
      );
      expect(Date.now() - start).toBeLessThan(5000);

      // The connection is still usable
      const { data } = await ds.queryOrThrow(
        sql<{ ok: number }>`SELECT 1 as ok`
      );

      expect(data).toStrictEqual([{ ok: 1 }]);
    });

    it("should not run the query when the signal is already aborted", async ({
      ds,
    }) => {
      const result = await ds.query(
        sql`CREATE TABLE aborted AS SELECT 1 as a`,
        {
          signal: AbortSignal.abort(),
        }
      );

      // The abort reason, its message differs between runtimes
      expect(result.error?.code).toBe("ABORTED");
      expect(result.error?.cause).toMatchObject({ name: "AbortError" });
      await expect(
        ds.queryOrThrow(sql`SELECT 1`, { signal: AbortSignal.abort() })
      ).rejects.toThrow(
        expect.objectContaining({
          code: "ABORTED",
          statusCode: 499,
          cause: expect.objectContaining({ name: "AbortError" }),
        })
      );

      const { data } = await ds.queryOrThrow(
        sql<{
          count: number;
        }>`SELECT count(*)::INTEGER as count FROM duckdb_tables() WHERE table_name = 'aborted'`
      );

      expect(data).toStrictEqual([{ count: 0 }]);
    });
  });

  describe("timeout", () => {
    const slowQuery = sql<{
      count: string;
    }>`SELECT count(*) as count FROM range(100000000000) t1`;
    const timeoutError = {
      code: "ABORTED",
      cause: expect.objectContaining({ name: "TimeoutError" }),
    };

    it("should abort the query after the timeout", async ({ ds }) => {
      const { error } = await ds.query(slowQuery, { timeout: 50 });

      expect(error).toMatchObject(timeoutError);
      await expect(
        ds.queryOrThrow(slowQuery, { timeout: 50 })
      ).rejects.toMatchObject({ ...timeoutError, statusCode: 504 });

      // The connection is still usable
      const { data } = await ds.queryOrThrow(sql`SELECT 1 as ok`, {
        timeout: 5000,
      });

      expect(data).toStrictEqual([{ ok: 1 }]);
    });

    it("should abort with the first of the timeout and the signal", async ({
      ds,
    }) => {
      const byTimeout = await ds.query(slowQuery, {
        timeout: 50,
        signal: new AbortController().signal,
      });

      expect(byTimeout.error).toMatchObject(timeoutError);

      const controller = new AbortController();
      const reason = new Error("client left");
      setTimeout(() => {
        controller.abort(reason);
      }, 50);
      const bySignal = await ds.query(slowQuery, {
        timeout: 60_000,
        signal: controller.signal,
      });

      expect(bySignal.error?.code).toBe("ABORTED");
      expect(bySignal.error?.cause).toBe(reason);
    });

    it("should not wait for a statement sent directly on the connection", async ({
      ds,
    }) => {
      const direct = ds
        .getConnection()
        .run("SELECT count(*) FROM range(100000000000)")
        .then(() => "done")
        .catch(() => "interrupted");

      const { error } = await ds.query(slowQuery, { timeout: 50 });

      expect(error).toMatchObject(timeoutError);
      await expect(direct).resolves.toBe("interrupted");
    });

    it("should not interrupt the other queries of the connection", async ({
      ds,
    }) => {
      const controller = new AbortController();
      const reason = new Error("end of the test");
      // never ends by itself
      const long = ds.query(slowQuery, { signal: controller.signal });

      const waiting = await ds.query(slowQuery, { timeout: 20 });
      const stillRunning = await Promise.race([long, sleep(50, "running")]);
      controller.abort(reason);
      const { error } = await long;

      // given up while waiting for its turn
      expect(waiting.error).toMatchObject(timeoutError);
      expect(stillRunning).toBe("running");
      expect(error?.cause).toBe(reason);
    });

    it("should not deliver the rows already fetched after the timeout", async ({
      ds,
    }) => {
      const stream = ds.stream(sql`SELECT * FROM range(3)`, { timeout: 20 });
      await stream.next();
      await sleep(40);

      await expect(stream.next()).rejects.toMatchObject(timeoutError);
    });

    it("should use the default of the datasource in all the query methods", async ({
      ds,
    }) => {
      const dsTimeout = new DuckdbDatasource({
        connection: ds.getConnection(),
        defaultOptions: { query: { timeout: 50 } },
      });

      const results = [
        await dsTimeout.query(slowQuery),
        await dsTimeout.queryOne(slowQuery),
      ];

      expect(results.map((result) => result.error)).toStrictEqual([
        expect.objectContaining(timeoutError),
        expect.objectContaining(timeoutError),
      ]);
      await expect(dsTimeout.queryOrThrow(slowQuery)).rejects.toMatchObject(
        timeoutError
      );
      await expect(dsTimeout.queryOneOrThrow(slowQuery)).rejects.toMatchObject(
        timeoutError
      );
    });

    it("should use the default of the datasource in a transaction", async ({
      ds,
    }) => {
      const dsTimeout = new DuckdbDatasource({
        connection: ds.getConnection(),
        defaultOptions: { query: { timeout: 50 } },
      });

      const { error } = await dsTimeout.transaction(
        async (tx) => await tx.queryOrThrow(slowQuery)
      );

      expect(error?.code).toBe("ROLLED_BACK");
      expect(error?.cause).toMatchObject(timeoutError);
    });

    it("should abort a stream with its own default, not the query one", async ({
      ds,
    }) => {
      const consume = async (defaultOptions: {
        query?: { timeout: number };
        stream?: { timeout: number };
      }) => {
        const dsTimeout = new DuckdbDatasource({
          connection: ds.getConnection(),
          defaultOptions,
        });
        let count = 0;
        for await (const _row of dsTimeout.stream(
          sql`SELECT * FROM range(5000)`
        )) {
          if (count === 0) {
            await sleep(60);
          }
          count++;
        }
        return count;
      };

      await expect(consume({ query: { timeout: 20 } })).resolves.toBe(5000);
      await expect(consume({ stream: { timeout: 20 } })).rejects.toMatchObject(
        timeoutError
      );
    });

    it("should return an error for an invalid timeout, and throw for a default", async ({
      ds,
    }) => {
      const { error } = await ds.query(sql`SELECT 1`, { timeout: -1 });

      expect(error?.code).toBe("QUERY_FAILED");
      expect(error?.message).toMatch(/Invalid timeout '-1'/);
      expect(
        () =>
          new DuckdbDatasource({
            connection: ds.getConnection(),
            defaultOptions: { query: { timeout: -1 } },
          })
      ).toThrow(/Invalid timeout '-1'/);
    });

    it.for(["query", "transaction"] as const)(
      "should refuse an invalid default retry (%s)",
      (kind, { ds }) => {
        expect(
          () =>
            new DuckdbDatasource({
              connection: ds.getConnection(),
              defaultOptions: { [kind]: { retry: { maxAttempts: 0 } } },
            })
        ).toThrow("retry.maxAttempts must be a positive integer, got 0");
      }
    );
  });

  describe("stream", () => {
    type Row = { id: number; name: string };
    // More rows than a DuckDB chunk (2048)
    const rowsSql = sql<Row>`SELECT range::INTEGER as id, 'name-' || range as name FROM range(5000)`;

    const createLoggedDatasource = (ds: DuckdbDatasource) => {
      const logger = {
        debug: vi.fn<() => void>(),
        info: vi.fn<() => void>(),
        error: vi.fn<() => void>(),
        warn: vi.fn<() => void>(),
      };
      return {
        logger,
        loggedDs: new DuckdbDatasource({
          connection: ds.getConnection(),
          logger: logger as never,
        }),
      };
    };

    it("should stream the same rows as query", async ({ ds }) => {
      const streamed = await Array.fromAsync(ds.stream(rowsSql));
      const { data } = await ds.queryOrThrow(rowsSql);

      expect(streamed).toHaveLength(5000);
      expect(streamed).toStrictEqual(data);

      expectTypeOf(streamed).toEqualTypeOf<Row[]>();
    });

    it("should log the execution once the stream is fully consumed", async ({
      ds,
    }) => {
      const { logger, loggedDs } = createLoggedDatasource(ds);
      await Array.fromAsync(loggedDs.stream(rowsSql, { name: "rows" }));

      expect(logger.info).toHaveBeenCalledExactlyOnceWith(
        'Streaming query "{queryName}" executed in {timeMs}ms, streamed {affectedRows} row(s)',
        expect.objectContaining({
          queryName: "rows",
          method: "stream",
          affectedRows: 5000,
        })
      );
      expect(logger.error).not.toHaveBeenCalled();
    });

    it("should support leaving the stream early", async ({ ds }) => {
      const { logger, loggedDs } = createLoggedDatasource(ds);
      for await (const row of loggedDs.stream(rowsSql)) {
        expect(row).toStrictEqual({ id: 0, name: "name-0" });

        break;
      }

      expect(logger.info).toHaveBeenCalledExactlyOnceWith(
        expect.any(String),
        expect.objectContaining({ affectedRows: 1 })
      );

      // The connection is still usable
      const { data } = await ds.queryOrThrow(
        sql<{ ok: number }>`SELECT 1 as ok`
      );

      expect(data).toStrictEqual([{ ok: 1 }]);
    });

    it("should only log the error and throw with the duckdb error as cause when the query fails", async ({
      ds,
    }) => {
      const { logger, loggedDs } = createLoggedDatasource(ds);

      await expect(
        Array.fromAsync(loggedDs.stream(sql`SELECT FRM 1`, { name: "nok" }))
      ).rejects.toThrow(
        expect.objectContaining({
          message: expect.stringContaining("Parser Error"),
          cause: expect.any(Error),
        })
      );
      expect(logger.error).toHaveBeenCalledExactlyOnceWith(
        'Streaming query "{queryName}" failed: {errorMessage}',
        expect.objectContaining({
          queryName: "nok",
          errorMessage: expect.stringContaining("Parser Error"),
        })
      );
      expect(logger.info).not.toHaveBeenCalled();
    });

    it("should not run the query when the signal is already aborted", async ({
      ds,
    }) => {
      await expect(
        Array.fromAsync(
          ds.stream(sql`CREATE TABLE aborted_stream AS SELECT 1 as a`, {
            signal: AbortSignal.abort(),
          })
        )
      ).rejects.toThrow(
        expect.objectContaining({
          code: "ABORTED",
          cause: expect.objectContaining({ name: "AbortError" }),
        })
      );

      const { data } = await ds.queryOrThrow(
        sql<{
          count: number;
        }>`SELECT count(*)::INTEGER as count FROM duckdb_tables() WHERE table_name = 'aborted_stream'`
      );

      expect(data).toStrictEqual([{ count: 0 }]);
    });

    it("should stop between chunks when aborted", async ({ ds }) => {
      const controller = new AbortController();
      let received = 0;

      await expect(async () => {
        for await (const _row of ds.stream(rowsSql, {
          signal: controller.signal,
        })) {
          received++;
          controller.abort();
        }
      }).rejects.toThrow(
        expect.objectContaining({
          cause: expect.objectContaining({ name: "AbortError" }),
        })
      );
      // The rest of the first chunk is still yielded, not the next chunks
      expect(received).toBeLessThanOrEqual(2048);

      const { data } = await ds.queryOrThrow(
        sql<{ ok: number }>`SELECT 1 as ok`
      );

      expect(data).toStrictEqual([{ ok: 1 }]);
    });

    describe("with another query aborted while the stream is open", () => {
      const rowCount = 50_000;

      /** Aborted once sent, before DuckDB has refused it. */
      const abortOther = async (ds: DuckdbDatasource) => {
        const controller = new AbortController();
        const connection = ds.getConnection();
        const send = connection.runAndReadAll.bind(connection);
        vi.spyOn(connection, "runAndReadAll").mockImplementationOnce(
          async (...args) => {
            const refused = send(...args);
            controller.abort(new Error("not the stream"));
            return await refused;
          }
        );
        const { error } = await ds.query(sql`SELECT 1 AS ok`, {
          signal: controller.signal,
        });
        return error?.code;
      };

      const readAll = async (ds: DuckdbDatasource) => {
        const stream = ds.stream(sql`SELECT * FROM range(${rowCount})`);
        await stream.next();
        const code = await abortOther(ds);
        const rest = await Array.fromAsync(stream);
        return { code, rows: rest.length + 1 };
      };

      it("should read all the rows", async ({ ds }) => {
        await expect(readAll(ds)).resolves.toStrictEqual({
          code: "ABORTED",
          rows: rowCount,
        });
      });

      it("should read all the rows in a withConnection() callback", async ({
        ds,
      }) => {
        const manager = new DuckdbConnectionManager({
          instance: ds.getConnection().instance,
        });
        const managed = new DuckdbDatasource({ connection: manager });

        await expect(managed.withConnection(readAll)).resolves.toStrictEqual({
          code: "ABORTED",
          rows: rowCount,
        });

        await manager.close();
      });

      it("should still stop the stream with its own signal", async ({ ds }) => {
        const controller = new AbortController();
        const reason = new Error("the stream");
        const stream = ds.stream(
          sql`SELECT count(*) FROM range(100000000000) t1`,
          { signal: controller.signal }
        );
        const reading = stream.next();
        await sleep(50);
        controller.abort(reason);

        await expect(reading).rejects.toMatchObject({
          code: "ABORTED",
          cause: reason,
        });
      });

      it("should interrupt the next queries once the stream has ended", async ({
        ds,
      }) => {
        const slow = sql`SELECT count(*) FROM range(100000000000) t1`;
        const numbers = sql`SELECT * FROM range(${rowCount})`;
        // read to the end, then left before
        await Array.fromAsync(ds.stream(numbers));
        const afterEnd = await ds.query(slow, { timeout: 50 });
        for await (const _row of ds.stream(numbers)) {
          break;
        }
        const afterBreak = await ds.query(slow, { timeout: 50 });

        expect(afterEnd.error?.code).toBe("ABORTED");
        expect(afterBreak.error?.code).toBe("ABORTED");
      });

      it("should interrupt a query that DuckDB runs next to a result already in memory", async ({
        ds,
      }) => {
        await ds.queryOrThrow(sql`CREATE TABLE in_memory (id INTEGER)`);
        const stream = ds.stream(
          sql`INSERT INTO in_memory SELECT * FROM range(5) RETURNING id`
        );
        await stream.next();

        const { error } = await ds.query(
          sql`SELECT count(*) FROM range(100000000000) t1`,
          { timeout: 50 }
        );
        const rest = await Array.fromAsync(stream);

        expect(error?.code).toBe("ABORTED");
        expect(rest).toHaveLength(4);
      });
    });

    it("should interrupt a chunk being fetched when aborted", async ({
      ds,
    }) => {
      const start = Date.now();

      await expect(
        Array.fromAsync(
          ds.stream(sql`SELECT count(*) FROM range(100000000000) t1`, {
            signal: AbortSignal.timeout(100),
          })
        )
      ).rejects.toThrow(
        expect.objectContaining({
          message: expect.stringMatching(/^Query aborted: .*Interrupted/),
          code: "ABORTED",
          statusCode: 504,
          cause: expect.objectContaining({ name: "TimeoutError" }),
        })
      );
      expect(Date.now() - start).toBeLessThan(5000);
    });
  });

  describe("queryOne logging", () => {
    type Row = { id: number };

    it("should log more than one row as a warning and no row at debug level", async ({
      ds,
    }) => {
      const logger = {
        debug: vi.fn<(message: string, properties?: unknown) => void>(),
        info: vi.fn<(message: string, properties?: unknown) => void>(),
        error: vi.fn<(message: string, properties?: unknown) => void>(),
        warn: vi.fn<(message: string, properties?: unknown) => void>(),
      };
      const loggedDs = new DuckdbDatasource({
        connection: ds.getConnection(),
        logger: logger as never,
      });

      await loggedDs.queryOne(
        sql<Row>`SELECT range::INTEGER as id FROM range(1, 4)`,
        { name: "tooMany" }
      );

      expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
        'Query "{queryName}" expected one row, received {rowCount}',
        expect.objectContaining({
          queryName: "tooMany",
          source: "duckdb",
          method: "queryOne",
          rowCount: 3,
        })
      );

      await loggedDs.queryOne(
        sql<Row>`SELECT range::INTEGER as id FROM range(1, 4) WHERE id = ${50}::INTEGER`
      );

      expect(logger.debug).toHaveBeenCalledWith(
        'Query "{queryName}" returned no row',
        expect.objectContaining({ method: "queryOne", rowCount: 0 })
      );
      expect(logger.warn).toHaveBeenCalledOnce();
    });
  });

  describe("logParams", () => {
    it("should leave the params out of the logs when disabled", async ({
      ds,
    }) => {
      const logger = {
        debug: vi.fn<() => void>(),
        info: vi.fn<() => void>(),
        error: vi.fn<() => void>(),
        warn: vi.fn<() => void>(),
      };
      const secretDs = new DuckdbDatasource({
        connection: ds.getConnection(),
        logger: logger as never,
        logParams: false,
      });
      const secret = "secret-value";
      const query = sql<{ v: string }>`SELECT ${secret} as v`;

      const { meta } = await secretDs.queryOrThrow(query);
      await Array.fromAsync(secretDs.stream(query));

      const logged = [
        ...logger.debug.mock.calls,
        ...logger.info.mock.calls,
      ] as unknown[][];

      expect(logged).toHaveLength(4);

      for (const [, properties] of logged) {
        expect(properties).not.toHaveProperty("params");
      }

      expect(JSON.stringify(logged)).not.toContain(secret);
      // Still available in the result meta
      expect(meta.getSpans()[0]).toMatchObject({ params: [secret] });
    });
  });

  describe("Logger", () => {
    let logBuffer: LogRecord[] = [];

    beforeEach(async () => {
      await configure({
        sinks: {
          buffer: (record) => {
            logBuffer.push(record);
          },
          console: getConsoleSink({
            nonBlocking: {
              bufferSize: 1000, // Flush after 1000 records
              flushInterval: 50, // Flush every 50ms
            },
            formatter: prettyFormatter,
          }),
        },
        loggers: [
          {
            category: ["logtape", "meta"],
            lowestLevel: "error",
            sinks: ["console"],
          },
          {
            category: ["flowblade", "duckdb"],
            lowestLevel: "debug",
            sinks: ["buffer"],
          },
        ],
      });
    });

    afterEach(async () => {
      await reset();
      logBuffer = [];
    });

    it("should log success", async ({ ds }) => {
      const { meta } = await ds.query(sql`SELECT 'test'`, {
        name: "TEST",
      });

      expect(logBuffer[0]).toMatchObject({
        category: flowbladeLogtapeDuckdbConfig.categories,
        level: "debug",
        rawMessage: 'Executing query "{queryName}"',
        message: ['Executing query "', "TEST", '"'],
        properties: {
          queryName: "TEST",
          sql: "SELECT 'test'",
          params: [],
        },
      });
      expect(logBuffer[1]).toMatchObject({
        category: flowbladeLogtapeDuckdbConfig.categories,
        level: "info",
        rawMessage:
          'Query "{queryName}" executed in {timeMs}ms, affected {affectedRows} row(s)',
        message: [
          'Query "',
          "TEST",
          '" executed in ',
          meta.getTotalTimeMs(),
          "ms, affected ",
          1,
          " row(s)",
        ],
        properties: {
          queryName: "TEST",
          sql: "SELECT 'test'",
          params: [],
          affectedRows: 1,
          timeMs: meta.getTotalTimeMs(),
        },
      });
    });

    it("should log error", async ({ ds }) => {
      const { meta } = await ds.query(sql`SELECT err`, {
        name: "ERROR",
      });

      expect(logBuffer[0]).toMatchObject({
        category: flowbladeLogtapeDuckdbConfig.categories,
        level: "debug",
        rawMessage: 'Executing query "{queryName}"',
        message: ['Executing query "', "ERROR", '"'],
        properties: {
          queryName: "ERROR",
          sql: "SELECT err",
          params: [],
        },
      });
      expect(logBuffer[1]).toMatchObject({
        category: flowbladeLogtapeDuckdbConfig.categories,
        level: "error",
        message: [
          'Query "',
          "ERROR",
          '" failed: ',
          expect.stringMatching(/^Binder(.*)FROM clause is missing/),
          "",
        ],
        rawMessage: 'Query "{queryName}" failed: {errorMessage}',
        properties: {
          queryName: "ERROR",
          errorMessage: expect.stringMatching(
            /^Binder(.*)FROM clause is missing/
          ),
          sql: "SELECT err",
          params: [],
          affectedRows: 0,
          timeMs: meta.getTotalTimeMs(),
        },
      });
    });
  });
});

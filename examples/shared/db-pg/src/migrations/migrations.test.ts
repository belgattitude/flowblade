import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from "kysely";
import { describe, expect, it } from "vitest";

import { migrationProvider, migrations } from "./index.ts";

/**
 * A Kysely that runs nothing and records the SQL of the migrations.
 */
const createRecorder = () => {
  const statements: string[] = [];
  const db = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (kysely) => new PostgresIntrospector(kysely),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    log: (event) => {
      statements.push(event.query.sql);
    },
  });
  return { db, statements };
};

describe("migrations", () => {
  it("are ordered by name", async () => {
    const names = Object.keys(await migrationProvider.getMigrations());

    expect(names).toStrictEqual(names.toSorted());
    expect(names).toStrictEqual([
      "20261214120000_create-product",
      "20261214130000_add-brand-and-category",
    ]);
  });

  it("have names starting with a timestamp", () => {
    for (const name of Object.keys(migrations)) {
      expect(name).toMatch(/^\d{14}_[a-z0-9-]+$/);
    }
  });

  describe("create-product", () => {
    const migration = migrations["20261214120000_create-product"];

    it("creates the product table and its index", async () => {
      const { db, statements } = createRecorder();
      await migration?.up(db);

      expect(statements).toStrictEqual([
        'create table "product" ("id" integer generated always as identity primary key, "code" varchar(30) unique, "reference" varchar(40) unique, "barcode_ean13" char(13) unique, "name" varchar(200) not null, "flag_active" boolean default true not null, "created_at" timestamptz default now() not null, "updated_at" timestamptz)',
        'create index "product_name_idx" on "product" ("name")',
      ]);
    });

    it("drops the table", async () => {
      const { db, statements } = createRecorder();
      await migration?.down?.(db);

      expect(statements).toStrictEqual(['drop table "product"']);
    });
  });

  describe("add-brand-and-category", () => {
    const migration = migrations["20261214130000_add-brand-and-category"];

    it("creates the brands, the nested categories and the product links", async () => {
      const { db, statements } = createRecorder();
      await migration?.up(db);
      const sqlOf = (prefix: string) =>
        statements.filter((statement) => statement.trim().startsWith(prefix));

      expect(sqlOf('create table "brand"')).toHaveLength(1);
      expect(
        sqlOf('alter table "product" add column "brand_id"')
      ).toStrictEqual([
        'alter table "product" add column "brand_id" integer references "brand" ("id") on delete restrict',
      ]);

      // nested: a category references its parent, and siblings are unique
      const [category] = sqlOf('create table "category"');

      expect(category).toContain(
        '"parent_id" integer references "category" ("id") on delete restrict'
      );
      expect(category).toContain(
        'constraint "category_parent_id_name_key" unique nulls not distinct ("parent_id", "name")'
      );
      expect(sqlOf("CREATE TRIGGER category_prevent_cycle")).toHaveLength(1);

      const [link] = sqlOf('create table "product_category"');

      expect(link).toContain(
        'constraint "product_category_pkey" primary key ("product_id", "category_id")'
      );
      expect(link).toContain('references "product" ("id") on delete cascade');
      expect(link).toContain('references "category" ("id") on delete restrict');
    });

    it("reverts in the reverse order, products untouched", async () => {
      const { db, statements } = createRecorder();
      await migration?.down?.(db);

      expect(statements).toStrictEqual([
        'drop table "product_category"',
        'drop table "category"',
        "DROP FUNCTION category_prevent_cycle()",
        'alter table "product" drop column "brand_id"',
        'drop table "brand"',
      ]);
    });
  });
});

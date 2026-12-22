import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { sql } from "kysely";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDb } from "../../src/db.ts";
import type { Database } from "../../src/kysely-types.ts";
import { createMigrator } from "../../src/migrator.ts";

describe("migrations on postgres", () => {
  let container: StartedPostgreSqlContainer;
  let db: Kysely<Database>;

  beforeAll(async () => {
    container = await new PostgreSqlContainer(
      "postgres:19.0-alpine3.25"
    ).start();
    db = createDb({ connectionString: container.getConnectionUri() });
  });

  afterAll(async () => {
    await db?.destroy();
    await container?.stop();
  });

  const tableExists = async (name: string): Promise<boolean> => {
    const { rows } = await sql<{ exists: boolean }>`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = ${name}
      ) AS exists`.execute(db);
    return rows[0]?.exists === true;
  };

  const columnExists = async (table: string, column: string) => {
    const { rows } = await sql<{ exists: boolean }>`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${table} AND column_name = ${column}
      ) AS exists`.execute(db);
    return rows[0]?.exists === true;
  };

  it("runs up, then down", async () => {
    const migrator = createMigrator(db);

    const up = await migrator.migrateToLatest();

    expect(up.error).toBeUndefined();
    expect(up.results?.map((r) => [r.migrationName, r.status])).toStrictEqual([
      ["20261214120000_create-product", "Success"],
      ["20261214130000_add-brand-and-category", "Success"],
    ]);

    for (const table of ["product", "brand", "category", "product_category"]) {
      await expect(tableExists(table)).resolves.toBe(true);
    }

    // already up to date
    const again = await migrator.migrateToLatest();

    expect(again.results).toStrictEqual([]);

    // down reverts the last migration only: the brands and categories go,
    // the products stay
    const down = await migrator.migrateDown();

    expect(down.error).toBeUndefined();

    for (const table of ["brand", "category", "product_category"]) {
      await expect(tableExists(table)).resolves.toBe(false);
    }

    await expect(tableExists("product")).resolves.toBe(true);
    await expect(columnExists("product", "brand_id")).resolves.toBe(false);

    const downFirst = await migrator.migrateDown();

    expect(downFirst.error).toBeUndefined();
    await expect(tableExists("product")).resolves.toBe(false);

    // and up again, the migrations are repeatable
    const upAgain = await migrator.migrateToLatest();

    expect(upAgain.error).toBeUndefined();
    await expect(tableExists("product")).resolves.toBe(true);
    await expect(columnExists("product", "brand_id")).resolves.toBe(true);
  });

  it("creates a usable product table", async () => {
    const before = Date.now();
    const inserted = await db
      .insertInto("product")
      .values({
        name: "Chocolate",
        code: "CHOC-1",
        barcode_ean13: "5412345678900",
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    // defaults and the identity
    expect(inserted.id).toBeTypeOf("number");
    expect(inserted.flag_active).toBe(true);
    expect(inserted.created_at.getTime()).toBeGreaterThanOrEqual(before - 5000);
    expect(inserted.updated_at).toBeNull();
    expect(inserted.reference).toBeNull();

    const found = await db
      .selectFrom("product")
      .select(["id", "name"])
      .where("code", "=", "CHOC-1")
      .execute();

    expect(found).toStrictEqual([{ id: inserted.id, name: "Chocolate" }]);
  });

  it("enforces the constraints", async () => {
    // unique code
    await expect(
      db
        .insertInto("product")
        .values({ name: "Duplicate", code: "CHOC-1" })
        .execute()
    ).rejects.toThrow(/duplicate key value/);
    // the name is required
    await expect(
      sql`INSERT INTO product (code) VALUES ('NO-NAME')`.execute(db)
    ).rejects.toThrow(/null value in column "name"/);

    // several products without code, reference or barcode are fine
    await db
      .insertInto("product")
      .values([{ name: "a" }, { name: "b" }])
      .execute();

    // the identity can't be set
    await expect(
      sql`INSERT INTO product (id, name) VALUES (999, 'x')`.execute(db)
    ).rejects.toThrow(/cannot insert a non-DEFAULT value into column "id"/);
  });

  describe("brands", () => {
    it("belongs a product to a brand", async () => {
      const brand = await db
        .insertInto("brand")
        .values({ name: "Acme" })
        .returningAll()
        .executeTakeFirstOrThrow();

      expect(brand.created_at).toBeInstanceOf(Date);

      const product = await db
        .insertInto("product")
        .values({ name: "Acme bar", brand_id: brand.id })
        .returning(["id", "brand_id"])
        .executeTakeFirstOrThrow();

      expect(product.brand_id).toBe(brand.id);

      const joined = await db
        .selectFrom("product")
        .innerJoin("brand", "brand.id", "product.brand_id")
        .select(["product.name as product", "brand.name as brand"])
        .where("product.id", "=", product.id)
        .execute();

      expect(joined).toStrictEqual([{ product: "Acme bar", brand: "Acme" }]);
    });

    it("keeps the brand optional, as the products created before it", async () => {
      const product = await db
        .insertInto("product")
        .values({ name: "No brand" })
        .returning("brand_id")
        .executeTakeFirstOrThrow();

      expect(product.brand_id).toBeNull();
    });

    it("enforces the constraints", async () => {
      await expect(
        db.insertInto("brand").values({ name: "Acme" }).execute()
      ).rejects.toThrow(/duplicate key value/);
      await expect(
        db
          .insertInto("product")
          .values({ name: "x", brand_id: 99_999 })
          .execute()
      ).rejects.toThrow(/foreign key constraint/);
      // a brand with products can't be deleted
      await expect(
        db.deleteFrom("brand").where("name", "=", "Acme").execute()
      ).rejects.toThrow(/foreign key constraint/);
    });
  });

  describe("categories", () => {
    const addCategory = (name: string, parent_id: number | null) =>
      db
        .insertInto("category")
        .values({ name, parent_id })
        .returning(["id", "parent_id", "name"])
        .executeTakeFirstOrThrow();

    // Food > Sweets > Chocolate > Dark, and Food > Drinks
    let food: { id: number };
    let sweets: { id: number };
    let chocolate: { id: number };
    let dark: { id: number };

    beforeAll(async () => {
      food = await addCategory("Food", null);
      sweets = await addCategory("Sweets", food.id);
      chocolate = await addCategory("Chocolate", sweets.id);
      dark = await addCategory("Dark", chocolate.id);
      await addCategory("Drinks", food.id);
    });

    it("nests categories at any depth", async () => {
      const { rows } = await sql<{ path: string; depth: number }>`
        WITH RECURSIVE tree AS (
          SELECT id, name::text AS path, 0 AS depth
          FROM category WHERE parent_id IS NULL
          UNION ALL
          SELECT c.id, tree.path || ' > ' || c.name, tree.depth + 1
          FROM category c JOIN tree ON c.parent_id = tree.id
        )
        SELECT path, depth FROM tree ORDER BY path`.execute(db);

      expect(rows).toStrictEqual([
        { path: "Food", depth: 0 },
        { path: "Food > Drinks", depth: 1 },
        { path: "Food > Sweets", depth: 1 },
        { path: "Food > Sweets > Chocolate", depth: 2 },
        { path: "Food > Sweets > Chocolate > Dark", depth: 3 },
      ]);
    });

    it("has distinct names for the siblings, the roots included", async () => {
      await expect(addCategory("Sweets", food.id)).rejects.toThrow(
        /duplicate key value/
      );
      await expect(addCategory("Food", null)).rejects.toThrow(
        /duplicate key value/
      );
      // the same name under another parent is fine
      await expect(addCategory("Dark", sweets.id)).resolves.toMatchObject({
        name: "Dark",
      });
    });

    it("rejects an unknown parent", async () => {
      await expect(addCategory("Orphan", 99_999)).rejects.toThrow(
        /foreign key constraint/
      );
    });

    it("refuses a category to become its own ancestor", async () => {
      // itself
      await expect(
        db
          .updateTable("category")
          .set({ parent_id: food.id })
          .where("id", "=", food.id)
          .execute()
      ).rejects.toThrow(/can not be its own ancestor/);
      // below one of its descendants
      await expect(
        db
          .updateTable("category")
          .set({ parent_id: dark.id })
          .where("id", "=", food.id)
          .execute()
      ).rejects.toThrow(/can not be its own ancestor/);

      // moving a branch elsewhere is fine
      await db
        .updateTable("category")
        .set({ parent_id: food.id })
        .where("id", "=", chocolate.id)
        .execute();
    });

    it("keeps a category with children", async () => {
      await expect(
        db.deleteFrom("category").where("id", "=", food.id).execute()
      ).rejects.toThrow(/foreign key constraint/);
    });
  });

  describe("product categories", () => {
    it("belongs a product to many categories, and a category to many products", async () => {
      const category = (name: string) =>
        db
          .selectFrom("category")
          .select("id")
          .where("name", "=", name)
          .orderBy("id")
          .executeTakeFirstOrThrow();
      const [sweets, chocolate, drinks] = await Promise.all([
        category("Sweets"),
        category("Chocolate"),
        category("Drinks"),
      ]);
      const [a, b] = await db
        .insertInto("product")
        .values([{ name: "Cocoa drink" }, { name: "Chocolate bar" }])
        .returning("id")
        .execute();
      const [pa, pb] = [a?.id ?? 0, b?.id ?? 0];

      await db
        .insertInto("product_category")
        .values([
          { product_id: pa, category_id: drinks.id },
          { product_id: pa, category_id: chocolate.id },
          { product_id: pb, category_id: chocolate.id },
          { product_id: pb, category_id: sweets.id },
        ])
        .execute();

      const ofProduct = await db
        .selectFrom("product_category")
        .innerJoin("category", "category.id", "product_category.category_id")
        .select("category.name")
        .where("product_id", "=", pa)
        .orderBy("category.name")
        .execute();

      expect(ofProduct.map((c) => c.name)).toStrictEqual([
        "Chocolate",
        "Drinks",
      ]);

      const ofCategory = await db
        .selectFrom("product_category")
        .innerJoin("product", "product.id", "product_category.product_id")
        .select("product.name")
        .where("category_id", "=", chocolate.id)
        .orderBy("product.name")
        .execute();

      expect(ofCategory.map((p) => p.name)).toStrictEqual([
        "Chocolate bar",
        "Cocoa drink",
      ]);

      // the same link twice
      await expect(
        db
          .insertInto("product_category")
          .values({ product_id: pa, category_id: drinks.id })
          .execute()
      ).rejects.toThrow(/duplicate key value/);
      // a category holding products can't be deleted
      await expect(
        db.deleteFrom("category").where("id", "=", drinks.id).execute()
      ).rejects.toThrow(/foreign key constraint/);

      // deleting a product deletes its links only
      await db.deleteFrom("product").where("id", "=", pa).execute();
      const remaining = await db
        .selectFrom("product_category")
        .select("product_id")
        .execute();

      expect(remaining.every((r) => r.product_id === pb)).toBe(true);
      await expect(
        db
          .selectFrom("category")
          .select("id")
          .where("id", "=", drinks.id)
          .execute()
      ).resolves.toHaveLength(1);
    });
  });
});

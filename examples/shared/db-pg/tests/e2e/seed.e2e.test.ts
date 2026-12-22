import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { sql } from "kysely";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDb } from "../../src/db.ts";
import type { Database } from "../../src/kysely-types.ts";
import { createMigrator } from "../../src/migrator.ts";
import {
  seed,
  seedBrands,
  seedCategories,
  seedProducts,
} from "../../src/seed.ts";
import type { CategorySeed } from "../../src/seed.ts";

const countNodes = (nodes: readonly CategorySeed[]): number =>
  nodes.reduce((sum, node) => sum + 1 + countNodes(node.children ?? []), 0);

describe("seed on postgres", () => {
  let container: StartedPostgreSqlContainer;
  let db: Kysely<Database>;

  beforeAll(async () => {
    container = await new PostgreSqlContainer(
      "postgres:19.0-alpine3.25"
    ).start();
    db = createDb({ connectionString: container.getConnectionUri() });
    const { error } = await createMigrator(db).migrateToLatest();
    if (error !== undefined) {
      throw error instanceof Error ? error : new Error("Migration failed");
    }
  });

  afterAll(async () => {
    await db?.destroy();
    await container?.stop();
  });

  const tree = async () => {
    const { rows } = await sql<{ path: string }>`
      WITH RECURSIVE tree AS (
        SELECT id, name::text AS path FROM category WHERE parent_id IS NULL
        UNION ALL
        SELECT c.id, tree.path || ' > ' || c.name
        FROM category c JOIN tree ON c.parent_id = tree.id
      )
      SELECT path FROM tree ORDER BY path`.execute(db);
    return rows.map((row) => row.path);
  };

  it("creates the brands and the nested categories", async () => {
    const result = await seed(db);

    expect(result).toStrictEqual({
      brands: seedBrands.length,
      categories: countNodes(seedCategories),
      products: seedProducts.length,
    });

    const brands = await db.selectFrom("brand").select("name").execute();

    expect(brands.map((b) => b.name).toSorted()).toStrictEqual(
      seedBrands.toSorted()
    );

    const paths = await tree();

    expect(paths).toHaveLength(countNodes(seedCategories));
    expect(paths).toContain("Food > Sweets > Chocolate > Dark");
    // same name, different parents
    expect(paths).toContain("Food > Dairy > Milk");
    expect(paths).toContain("Food > Sweets > Chocolate > Milk");

    // the roots have no parent
    const roots = await db
      .selectFrom("category")
      .select("name")
      .where("parent_id", "is", null)
      .orderBy("name")
      .execute();

    expect(roots.map((r) => r.name)).toStrictEqual([
      "Drinks",
      "Food",
      "Household",
    ]);
  });

  it("gives every product a brand and a category", async () => {
    const products = await db
      .selectFrom("product")
      .leftJoin("product_category", "product_category.product_id", "product.id")
      .select([
        "product.id",
        "product.brand_id",
        "product_category.category_id",
      ])
      .execute();

    expect(products).toHaveLength(seedProducts.length);

    for (const product of products) {
      expect(product.brand_id).not.toBeNull();
      expect(product.category_id).not.toBeNull();
    }

    // every leaf category holds a product
    const empty = await db
      .selectFrom("category")
      .select("id")
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom("category as child")
              .select("child.id")
              .whereRef("child.parent_id", "=", "category.id")
          )
        )
      )
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom("product_category")
              .select("product_category.product_id")
              .whereRef("product_category.category_id", "=", "category.id")
          )
        )
      )
      .execute();

    expect(empty).toStrictEqual([]);
  });

  it("can run again: nothing is duplicated", async () => {
    const before = await tree();

    await expect(seed(db)).resolves.toStrictEqual({
      brands: 0,
      categories: 0,
      products: 0,
    });
    await expect(tree()).resolves.toStrictEqual(before);
    await expect(
      db.selectFrom("brand").select("id").execute()
    ).resolves.toHaveLength(seedBrands.length);
  });

  it("only adds what is missing", async () => {
    // a brand and a category can't be deleted while a product uses them
    await db
      .deleteFrom("product")
      .where("brand_id", "in", (eb) =>
        eb.selectFrom("brand").select("id").where("name", "=", "Cocoa & Co")
      )
      .execute();
    await db.deleteFrom("brand").where("name", "=", "Cocoa & Co").execute();
    await db.deleteFrom("category").where("name", "=", "Candy").execute();

    await expect(seed(db)).resolves.toStrictEqual({
      brands: 1,
      categories: 1,
      products: 4,
    });
    await expect(tree()).resolves.toContain("Food > Sweets > Candy");
  });
});

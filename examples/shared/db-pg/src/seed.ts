import type { Kysely } from "kysely";

import type { Database } from "./kysely-types.ts";

export interface CategorySeed {
  name: string;
  children?: readonly CategorySeed[];
}

export const seedBrands: readonly string[] = [
  "Alpine Dairy",
  "Cocoa & Co",
  "Fresh Garden",
  "Golden Fields",
  "Maison Boulanger",
  "Pure Home",
  "Sunrise Beverages",
];

/** The root categories, each with its nested children */
export const seedCategories: readonly CategorySeed[] = [
  {
    name: "Food",
    children: [
      {
        name: "Bakery",
        children: [{ name: "Bread" }, { name: "Pastries" }],
      },
      {
        name: "Dairy",
        children: [{ name: "Milk" }, { name: "Cheese" }, { name: "Yogurt" }],
      },
      {
        name: "Sweets",
        children: [
          {
            name: "Chocolate",
            children: [{ name: "Dark" }, { name: "Milk" }, { name: "White" }],
          },
          { name: "Candy" },
        ],
      },
      {
        name: "Fruit & vegetables",
        children: [{ name: "Fruit" }, { name: "Vegetables" }],
      },
    ],
  },
  {
    name: "Drinks",
    children: [
      { name: "Water" },
      { name: "Soft drinks" },
      { name: "Juices" },
      { name: "Coffee & tea" },
    ],
  },
  {
    name: "Household",
    children: [{ name: "Cleaning" }, { name: "Paper" }],
  },
];

export interface ProductSeed {
  /** Unique, the products are matched on it */
  code: string;
  name: string;
  /** Name of a brand of `seedBrands` */
  brand: string;
  /** Path of a category of `seedCategories`, ie: "Food > Dairy > Milk" */
  category: string;
}

/**
 * Every product has a brand and a category, and every leaf category has
 * at least one product.
 */
export const seedProducts: readonly ProductSeed[] = [
  {
    code: "P-001",
    name: "Sourdough loaf",
    brand: "Maison Boulanger",
    category: "Food > Bakery > Bread",
  },
  {
    code: "P-002",
    name: "Butter croissant",
    brand: "Maison Boulanger",
    category: "Food > Bakery > Pastries",
  },
  {
    code: "P-003",
    name: "Whole milk 1L",
    brand: "Alpine Dairy",
    category: "Food > Dairy > Milk",
  },
  {
    code: "P-004",
    name: "Mountain cheese",
    brand: "Alpine Dairy",
    category: "Food > Dairy > Cheese",
  },
  {
    code: "P-005",
    name: "Greek yogurt",
    brand: "Alpine Dairy",
    category: "Food > Dairy > Yogurt",
  },
  {
    code: "P-006",
    name: "Dark chocolate 70%",
    brand: "Cocoa & Co",
    category: "Food > Sweets > Chocolate > Dark",
  },
  {
    code: "P-007",
    name: "Milk chocolate bar",
    brand: "Cocoa & Co",
    category: "Food > Sweets > Chocolate > Milk",
  },
  {
    code: "P-008",
    name: "White chocolate bar",
    brand: "Cocoa & Co",
    category: "Food > Sweets > Chocolate > White",
  },
  {
    code: "P-009",
    name: "Fruit gummies",
    brand: "Cocoa & Co",
    category: "Food > Sweets > Candy",
  },
  {
    code: "P-010",
    name: "Apples 1kg",
    brand: "Fresh Garden",
    category: "Food > Fruit & vegetables > Fruit",
  },
  {
    code: "P-011",
    name: "Carrots 1kg",
    brand: "Fresh Garden",
    category: "Food > Fruit & vegetables > Vegetables",
  },
  {
    code: "P-012",
    name: "Spring water 1.5L",
    brand: "Sunrise Beverages",
    category: "Drinks > Water",
  },
  {
    code: "P-013",
    name: "Cola 33cl",
    brand: "Sunrise Beverages",
    category: "Drinks > Soft drinks",
  },
  {
    code: "P-014",
    name: "Orange juice 1L",
    brand: "Sunrise Beverages",
    category: "Drinks > Juices",
  },
  {
    code: "P-015",
    name: "Ground coffee 250g",
    brand: "Golden Fields",
    category: "Drinks > Coffee & tea",
  },
  {
    code: "P-016",
    name: "Multi-surface cleaner",
    brand: "Pure Home",
    category: "Household > Cleaning",
  },
  {
    code: "P-017",
    name: "Kitchen paper towels",
    brand: "Pure Home",
    category: "Household > Paper",
  },
  {
    code: "P-018",
    name: "Rolled oats 1kg",
    brand: "Golden Fields",
    category: "Food > Bakery > Bread",
  },
];

export interface SeedResult {
  /** Rows created: what already existed is left as is */
  brands: number;
  categories: number;
  products: number;
}

/**
 * Insert the sample brands, (nested) categories and products, each product
 * having a brand and a category.
 *
 * Safe to run again: the brands are matched on their name, the categories
 * on their parent and name and the products on their code. What exists is
 * kept and only the missing is created, except the brand and the category of a
 * seed product which are set back to the seeded ones.
 */
export const seed = (db: Kysely<Database>): Promise<SeedResult> =>
  db.transaction().execute(async (trx) => {
    const brands = await trx
      .insertInto("brand")
      .values(
        seedBrands.map((name) => {
          return { name };
        })
      )
      .onConflict((oc) => oc.column("name").doNothing())
      .returning("id")
      .execute();

    let categories = 0;
    const categoryIds = new Map<string, number>();
    const insertTree = async (
      nodes: readonly CategorySeed[],
      parentId: number | null,
      parentPath: string | null
    ): Promise<void> => {
      for (const { name, children } of nodes) {
        const path = parentPath === null ? name : `${parentPath} > ${name}`;
        const inserted = await trx
          .insertInto("category")
          .values({ name, parent_id: parentId })
          .onConflict((oc) => oc.columns(["parent_id", "name"]).doNothing())
          .returning("id")
          .executeTakeFirst();
        // do nothing returns no row when it exists
        let id = inserted?.id;
        if (id === undefined) {
          const existing = await trx
            .selectFrom("category")
            .select("id")
            .where("name", "=", name)
            .where("parent_id", parentId === null ? "is" : "=", parentId)
            .executeTakeFirstOrThrow();
          ({ id } = existing);
        } else {
          categories += 1;
        }
        categoryIds.set(path, id);
        if (children !== undefined) {
          await insertTree(children, id, path);
        }
      }
    };
    await insertTree(seedCategories, null, null);

    const brandRows = await trx
      .selectFrom("brand")
      .select(["id", "name"])
      .where("name", "in", [...seedBrands])
      .execute();
    const brandIds = new Map(brandRows.map((brand) => [brand.name, brand.id]));
    const existingProducts = await trx
      .selectFrom("product")
      .select("code")
      .where(
        "code",
        "in",
        seedProducts.map((p) => p.code)
      )
      .execute();

    for (const { code, name, brand, category } of seedProducts) {
      const brandId = brandIds.get(brand);
      const categoryId = categoryIds.get(category);
      if (brandId === undefined || categoryId === undefined) {
        throw new Error(
          `Seed product ${code}: unknown brand '${brand}' or category '${category}'`
        );
      }
      const product = await trx
        .insertInto("product")
        .values({ code, name, brand_id: brandId })
        .onConflict((oc) =>
          oc.column("code").doUpdateSet({ brand_id: brandId })
        )
        .returning("id")
        .executeTakeFirstOrThrow();
      // one category per seed product
      await trx
        .deleteFrom("product_category")
        .where("product_id", "=", product.id)
        .where("category_id", "!=", categoryId)
        .execute();
      await trx
        .insertInto("product_category")
        .values({ product_id: product.id, category_id: categoryId })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }

    return {
      brands: brands.length,
      categories,
      products: seedProducts.length - existingProducts.length,
    };
  });

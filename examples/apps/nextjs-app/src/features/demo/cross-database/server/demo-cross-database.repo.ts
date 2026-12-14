import type { Database } from "@examples/db-pg/kysely-types";
import type { KyselyDatasource } from "@flowblade/source-kysely";
import { sql } from "@flowblade/sql-tag";
import { kyselySource } from "@flowblade/sqlduck/cross-database";
import type { CrossDatabase } from "@flowblade/sqlduck/cross-database";
import * as z from "zod";

/** Identifies the postgres database of the cached tables */
const CACHE_NAMESPACE = "pg-flowblade";
const CACHE_TAG = "reference-tables";
const CACHE_TTL = "10m";

export interface CategoryPathRow {
  id: number;
  name: string;
  depth: number;
  /** Full path of the category, ex: "Food > Drinks > Tea" */
  path: string;
  /** Number of brands in the postgres `brand` table (same for every row) */
  brandCount: number;
}

export interface ProductRow {
  id: number;
  code: string | null;
  name: string;
  brand: string | null;
  /** Name of the category, ex: "Tea" */
  category: string | null;
  /** Full path of the category, ex: "Drinks > Coffee & tea" */
  categoryPath: string | null;
}

/**
 * Illustrates a cross database query: the postgres `category` and `brand`
 * tables are materialized in temporary DuckDB tables, then a single DuckDB
 * query (recursive CTE, which postgres is not asked to run) combines them.
 *
 * @see https://github.com/belgattitude/flowblade/blob/main/packages/sqlduck/docs/cross-database.md
 */
export class DemoCrossDatabaseRepo {
  readonly #dsPg: KyselyDatasource<Database>;
  readonly #cross: CrossDatabase;

  /**
   * @param params.cross created with `getOrCreateCrossDatabase()`, see
   *        `cross-database.config.ts`
   */
  constructor(params: {
    dsPg: KyselyDatasource<Database>;
    cross: CrossDatabase;
  }) {
    this.#dsPg = params.dsPg;
    this.#cross = params.cross;
  }

  /*
   * The reference tables change rarely: their materialized tables are kept
   * for the next calls (shared by every method using them), until the ttl is
   * over or `invalidateReferences()` is called.
   *
   * Built per call: the connection of the datasource is registered at startup
   * (see instrumentation.ts), after this class is instantiated.
   */
  readonly #brands = () =>
    kyselySource(this.#dsPg, {
      cache: { namespace: CACHE_NAMESPACE, tags: [CACHE_TAG], ttl: CACHE_TTL },
      query: (qb) => qb.selectFrom("brand").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    });

  readonly #categories = () =>
    kyselySource(this.#dsPg, {
      cache: { namespace: CACHE_NAMESPACE, tags: [CACHE_TAG], ttl: CACHE_TTL },
      query: (qb) =>
        qb.selectFrom("category").select(["id", "parent_id", "name"]),
      schema: z.strictObject({
        id: z.int32(),
        name: z.string(),
        parent_id: z.int32().nullable(),
      }),
    });

  readonly #productCategories = () =>
    kyselySource(this.#dsPg, {
      cache: { namespace: CACHE_NAMESPACE, tags: [CACHE_TAG], ttl: CACHE_TTL },
      query: (qb) =>
        qb.selectFrom("product_category").select(["product_id", "category_id"]),
      schema: z.strictObject({
        product_id: z.int32(),
        category_id: z.int32(),
      }),
    });

  /** Drop the cached brands, categories and product categories */
  invalidateReferences = (): number =>
    this.#cross.cache.invalidate({ tags: [CACHE_TAG] });

  /**
   * Categories with their full path, resolved in DuckDB from the
   * postgres `parent_id` hierarchy.
   */
  categoryPaths = async () =>
    await this.#cross.query({
      sources: {
        brands: this.#brands(),
        categories: this.#categories(),
      },
      query: ({ dsDuck, ref, signal }) =>
        dsDuck.query(
          sql<CategoryPathRow>`
            WITH RECURSIVE tree(id, name, depth, path) AS (
              SELECT id, name, 0, name
              FROM ${ref.categories}
              WHERE parent_id IS NULL
              UNION ALL
              SELECT c.id, c.name, t.depth + 1, t.path || ' > ' || c.name
              FROM ${ref.categories} c
              JOIN tree t ON c.parent_id = t.id
            )
            SELECT
              t.id::INTEGER AS id,
              t.name,
              t.depth::INTEGER AS depth,
              t.path,
              b.count::INTEGER AS "brandCount"
            FROM tree t
            CROSS JOIN (SELECT count(*) AS count FROM ${ref.brands}) b
            ORDER BY t.path
          `,
          { name: "demo-cross-database-category-paths", signal }
        ),
    });

  /**
   * Products with their brand and category, joined in DuckDB: the postgres
   * `product`, `brand`, `category` and `product_category` tables are
   * materialized, the category path is resolved with a recursive CTE.
   */
  products = async () =>
    await this.#cross.query({
      sources: {
        brands: this.#brands(),
        categories: this.#categories(),
        productCategories: this.#productCategories(),
        products: kyselySource(this.#dsPg, {
          query: (qb) =>
            qb.selectFrom("product").select(["id", "code", "name", "brand_id"]),
          schema: z.strictObject({
            id: z.int32(),
            code: z.string().nullable(),
            name: z.string(),
            brand_id: z.int32().nullable(),
          }),
        }),
      },
      query: ({ dsDuck, ref, signal }) =>
        dsDuck.query(
          sql<ProductRow>`
            WITH RECURSIVE tree(id, name, path) AS (
              SELECT id, name, name
              FROM ${ref.categories}
              WHERE parent_id IS NULL
              UNION ALL
              SELECT c.id, c.name, t.path || ' > ' || c.name
              FROM ${ref.categories} c
              JOIN tree t ON c.parent_id = t.id
            )
            SELECT
              p.id::INTEGER AS id,
              p.code,
              p.name,
              b.name AS brand,
              t.name AS category,
              t.path AS "categoryPath"
            FROM ${ref.products} p
            LEFT JOIN ${ref.brands} b ON b.id = p.brand_id
            LEFT JOIN ${ref.productCategories} pc ON pc.product_id = p.id
            LEFT JOIN tree t ON t.id = pc.category_id
            ORDER BY p.code, p.id
          `,
          { name: "demo-cross-database-products", signal }
        ),
    });
}

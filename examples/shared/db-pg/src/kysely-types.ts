import type {
  GeneratedAlways,
  Generated,
  Insertable,
  Selectable,
  Updateable,
} from "kysely";

/**
 * Kept in sync by hand with the migrations (there is no codegen): a change in
 * the schema is a new migration and an update of these types.
 */
export interface ProductTable {
  id: GeneratedAlways<number>;
  code: string | null;
  reference: string | null;
  barcode_ean13: string | null;
  /** The brand of the product, null when unknown */
  brand_id: number | null;
  name: string;
  flag_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Date | null;
}

export interface BrandTable {
  id: GeneratedAlways<number>;
  name: string;
  created_at: Generated<Date>;
}

/** Categories are nested: `parent_id` is null for a root category */
export interface CategoryTable {
  id: GeneratedAlways<number>;
  parent_id: number | null;
  name: string;
  created_at: Generated<Date>;
}

/** A product belongs to many categories */
export interface ProductCategoryTable {
  product_id: number;
  category_id: number;
}

export interface Database {
  brand: BrandTable;
  category: CategoryTable;
  product: ProductTable;
  product_category: ProductCategoryTable;
}

export type Product = Selectable<ProductTable>;
export type NewProduct = Insertable<ProductTable>;
export type ProductUpdate = Updateable<ProductTable>;

export type Brand = Selectable<BrandTable>;
export type NewBrand = Insertable<BrandTable>;
export type BrandUpdate = Updateable<BrandTable>;

export type Category = Selectable<CategoryTable>;
export type NewCategory = Insertable<CategoryTable>;
export type CategoryUpdate = Updateable<CategoryTable>;

export type ProductCategory = Selectable<ProductCategoryTable>;
export type NewProductCategory = Insertable<ProductCategoryTable>;

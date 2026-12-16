import { sql } from "kysely";
import type { Kysely } from "kysely";

/**
 * - a product belongs to (at most) one brand
 * - a product belongs to many categories, and a category holds many products
 * - categories are nested: a category has (at most) one parent, no parent
 *   meaning a root category
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("brand")
    .addColumn("id", "integer", (col) =>
      col.primaryKey().generatedAlwaysAsIdentity()
    )
    .addColumn("name", "varchar(200)", (col) => col.notNull().unique())
    .addColumn("created_at", "timestamptz", (col) =>
      col.notNull().defaultTo(sql`now()`)
    )
    .execute();

  // Nullable: the products created before the brands have none. A brand
  // that still has products can't be deleted.
  await db.schema
    .alterTable("product")
    .addColumn("brand_id", "integer", (col) =>
      col.references("brand.id").onDelete("restrict")
    )
    .execute();
  await db.schema
    .createIndex("product_brand_id_idx")
    .on("product")
    .column("brand_id")
    .execute();

  await db.schema
    .createTable("category")
    .addColumn("id", "integer", (col) =>
      col.primaryKey().generatedAlwaysAsIdentity()
    )
    // null for a root category. A category with children can't be deleted.
    .addColumn("parent_id", "integer", (col) =>
      col.references("category.id").onDelete("restrict")
    )
    .addColumn("name", "varchar(200)", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) =>
      col.notNull().defaultTo(sql`now()`)
    )
    // siblings have distinct names; NULLS NOT DISTINCT applies it to the
    // root categories too (a plain unique treats each null as different)
    .addUniqueConstraint(
      "category_parent_id_name_key",
      ["parent_id", "name"],
      (c) => c.nullsNotDistinct()
    )
    .execute();
  await db.schema
    .createIndex("category_parent_id_idx")
    .on("category")
    .column("parent_id")
    .execute();

  // A foreign key can't prevent a category to become its own ancestor
  await sql`
    CREATE FUNCTION category_prevent_cycle() RETURNS trigger AS $$
    BEGIN
      IF NEW.parent_id IS NOT NULL AND EXISTS (
        WITH RECURSIVE ancestors(id, parent_id) AS (
          SELECT c.id, c.parent_id FROM category c WHERE c.id = NEW.parent_id
          UNION
          SELECT c.id, c.parent_id FROM category c
          JOIN ancestors a ON c.id = a.parent_id
        )
        SELECT 1 FROM ancestors WHERE id = NEW.id
      ) OR NEW.parent_id = NEW.id THEN
        RAISE EXCEPTION 'category % can not be its own ancestor', NEW.id
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `.execute(db);
  await sql`
    CREATE TRIGGER category_prevent_cycle
    BEFORE INSERT OR UPDATE OF parent_id ON category
    FOR EACH ROW EXECUTE FUNCTION category_prevent_cycle()
  `.execute(db);

  await db.schema
    .createTable("product_category")
    .addColumn("product_id", "integer", (col) =>
      col.notNull().references("product.id").onDelete("cascade")
    )
    .addColumn("category_id", "integer", (col) =>
      col.notNull().references("category.id").onDelete("restrict")
    )
    .addPrimaryKeyConstraint("product_category_pkey", [
      "product_id",
      "category_id",
    ])
    .execute();
  // the primary key serves the lookups by product, this one by category
  await db.schema
    .createIndex("product_category_category_id_idx")
    .on("product_category")
    .column("category_id")
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("product_category").execute();
  // the trigger is dropped with its table
  await db.schema.dropTable("category").execute();
  await sql`DROP FUNCTION category_prevent_cycle()`.execute(db);
  // the index and the foreign key are dropped with the column
  await db.schema.alterTable("product").dropColumn("brand_id").execute();
  await db.schema.dropTable("brand").execute();
}

import { sql } from "kysely";
import type { Kysely } from "kysely";

// Migrations don't use the Database types: they describe the schema at the
// time they were written, not the current one.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("product")
    .addColumn("id", "integer", (col) =>
      col.primaryKey().generatedAlwaysAsIdentity()
    )
    .addColumn("code", "varchar(30)", (col) => col.unique())
    .addColumn("reference", "varchar(40)", (col) => col.unique())
    .addColumn("barcode_ean13", "char(13)", (col) => col.unique())
    .addColumn("name", "varchar(200)", (col) => col.notNull())
    .addColumn("flag_active", "boolean", (col) => col.notNull().defaultTo(true))
    .addColumn("created_at", "timestamptz", (col) =>
      col.notNull().defaultTo(sql`now()`)
    )
    .addColumn("updated_at", "timestamptz")
    .execute();

  await db.schema
    .createIndex("product_name_idx")
    .on("product")
    .column("name")
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // the indexes and constraints are dropped with the table
  await db.schema.dropTable("product").execute();
}

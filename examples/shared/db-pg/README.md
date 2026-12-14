## @examples/db-pg

Example of a product database using PostgreSQL, Kysely and Kysely migrations.

### Quick start

Start a postgres (port `5432`), then run the migrations:

```bash
docker compose -f ../../../docker/postgres/compose.yml up -d --wait
pnpm migrate-latest
```

| Script | Description |
| --- | --- |
| `pnpm migrate-status` | List the migrations, executed or pending |
| `pnpm migrate-latest` | Run all the pending migrations |
| `pnpm migrate-up` / `migrate-down` | Run the next migration / revert the last one |
| `pnpm migrate-reset` | Revert all the migrations, then run them again (**loses the data**) |
| `pnpm seed` | Insert sample brands, nested categories and products, each with a brand and a category (safe to run again: only what is missing is created) |
| `pnpm test-unit` | Unit tests (the SQL of the migrations, no database needed) |
| `pnpm test-e2e` | Run the migrations on a postgres started by Testcontainers (needs docker) |

### Environment variables

Check the [.env](./.env) file for the environment variable used in this example.

```
DB_FLOWBLADE_POSTGRES_DSN="postgres://flowblade:flowblade@localhost:5432/flowblade"
```

### Usage

```typescript
import { createDb } from "@examples/db-pg/db";

const db = createDb(); // or createDb({ connectionString })

const products = await db
  .selectFrom("product")
  .select(["id", "name"])
  .where("flag_active", "=", true)
  .execute();

await db.destroy();
```

### The `product` table

Same columns as the `product` table of [`@examples/db-sqlserver`](../db-sqlserver), so both can be queried together (ie: with `CrossDatabase` of `@flowblade/sqlduck`).

| Column | Type |  |
| --- | --- | --- |
| `id` | `integer` | primary key, `generated always as identity` |
| `code` | `varchar(30)` | unique, nullable |
| `reference` | `varchar(40)` | unique, nullable |
| `barcode_ean13` | `char(13)` | unique, nullable |
| `name` | `varchar(200)` | required, indexed (`product_name_idx`) |
| `flag_active` | `boolean` | required, default `true` |
| `created_at` | `timestamptz` | required, default `now()` |
| `updated_at` | `timestamptz` | nullable |
| `brand_id` | `integer` | nullable, references `brand` (added by the second migration) |

### Brands and categories

A product belongs to **one brand** (optional: the products created before the brands have none) and to **many categories**. Categories are **nested**.

```
brand 1 ──< product >──< product_category >──< category ──┐
                                                 ▲        │ parent_id
                                                 └────────┘
```

| Table | Columns | Rules |
| --- | --- | --- |
| `brand` | `id`, `name`, `created_at` | unique `name`; can't be deleted while it has products |
| `category` | `id`, `parent_id`, `name`, `created_at` | `parent_id` is `null` for a root category; sibling names are unique, the roots included (`unique nulls not distinct`); can't be deleted while it has children or products; can't become its own ancestor (the `category_prevent_cycle` trigger) |
| `product_category` | `product_id`, `category_id` | primary key on both, so a link exists once; deleting a product deletes its links |

The whole tree, with the path of each category:

```typescript
const tree = await sql<{ id: number; path: string; depth: number }>`
  WITH RECURSIVE tree AS (
    SELECT id, name::text AS path, 0 AS depth
    FROM category WHERE parent_id IS NULL
    UNION ALL
    SELECT c.id, tree.path || ' > ' || c.name, tree.depth + 1
    FROM category c JOIN tree ON c.parent_id = tree.id
  )
  SELECT id, path, depth FROM tree ORDER BY path`.execute(db);
```

### Sample data

`pnpm seed` ([`src/seed.ts`](./src/seed.ts)) inserts 6 brands and 25 nested categories (Food, Drinks and Household, up to 4 levels deep). Brands are matched on their name and categories on their parent and name, so running it again creates nothing, and a partial state is completed. It does not create products. The `seed(db)` function is exported as `@examples/db-pg/seed`.

### Adding a migration

1. Create `src/migrations/<yyyyMMddHHmmss>_<name>.ts` exporting `up(db)` and `down(db)`, with a `Kysely<unknown>`: a migration describes the schema at the time it was written, not the current one.
2. Register it in [`src/migrations/index.ts`](./src/migrations/index.ts). Migrations run in the alphabetical order of their name, and an executed migration must never be renamed.
3. Update the table types of [`src/kysely-types.ts`](./src/kysely-types.ts) by hand: there is no codegen.
4. Add the expected SQL to the unit test, and run `pnpm test-e2e`.

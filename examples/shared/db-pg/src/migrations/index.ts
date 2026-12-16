import type { Migration, MigrationProvider } from "kysely/migration";

import * as createProduct from "./20261214120000_create-product.ts";
import * as addBrandAndCategory from "./20261214130000_add-brand-and-category.ts";

/**
 * The migrations, executed in the alphabetical order of their name: prefix
 * new ones with a timestamp, and never rename an executed one.
 */
export const migrations: Record<string, Migration> = {
  "20261214120000_create-product": createProduct,
  "20261214130000_add-brand-and-category": addBrandAndCategory,
};

export const migrationProvider: MigrationProvider = {
  // eslint-disable-next-line @typescript-eslint/require-await -- the interface is async
  getMigrations: async () => migrations,
};

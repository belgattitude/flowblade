import type { Kysely } from "kysely";
import { Migrator } from "kysely/migration";

import { migrationProvider } from "./migrations/index.ts";

/**
 * Kysely migrator running the migrations of this package.
 *
 * @example
 * ```typescript
 * const db = createDb();
 * const { error, results } = await createMigrator(db).migrateToLatest();
 * ```
 */
export const createMigrator = <TDatabase>(db: Kysely<TDatabase>): Migrator =>
  new Migrator({ db, provider: migrationProvider });

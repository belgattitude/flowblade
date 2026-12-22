import * as kysely from "kysely";

/**
 * Whether the tests run on Kysely 0.28 (see vitest.kysely-0-28.config.ts):
 * `Migrator` has moved to `kysely/migration` in 0.29.
 */
export const isKysely028 = "Migrator" in kysely;

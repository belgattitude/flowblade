export { compileDuckQuery } from "./compile-duck-query.ts";
export {
  // oxlint-disable-next-line typescript/no-deprecated -- the previous name, with a typo
  createDuckKysekyQueryBuilder,
  createDuckKyselyQueryBuilder,
} from "./create-duck-kysely-query-builder.ts";
export { KyselyQueryWithZodSchema } from "./kysely-query-with-zod-schema.ts";
// oxlint-disable-next-line typescript/no-deprecated -- replaced by CrossQuery, still exported
export { withMaterializedKyselyQuery } from "./with-materialized-kysely-query.ts";

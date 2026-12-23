import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from "kysely";

type KyselyQueryBuilder<in out TDatabase> = Pick<
  Kysely<TDatabase>,
  | "mergeInto"
  | "selectFrom"
  | "selectNoFrom"
  | "deleteFrom"
  | "updateTable"
  | "insertInto"
  | "replaceInto"
  | "with"
  | "withRecursive"
  | "withTables"
>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let kyselyCache: undefined | Kysely<any>;

/**
 * Create a Kysely query builder to write typed DuckDB queries. It only builds
 * them: a `DuckdbDatasource` runs them, see `compileDuckQuery()`.
 *
 * @example
 * ```typescript
 * import {
 *   compileDuckQuery,
 *   createDuckKyselyQueryBuilder,
 * } from "@flowblade/sqlduck/kysely";
 *
 * type DB = { user: { id: number; name: string } };
 *
 * const qb = createDuckKyselyQueryBuilder<DB>();
 * const query = qb.selectFrom("user").select(["id", "name"]);
 *
 * const { data } = await ds.queryOrThrow<DB["user"][]>(compileDuckQuery(query));
 * ```
 */
export const createDuckKyselyQueryBuilder = <TDatabase>(params?: {
  schema?: string;
}): KyselyQueryBuilder<TDatabase> => {
  kyselyCache ??= new Kysely<TDatabase>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
  const schema = params?.schema;
  if (schema !== undefined && schema !== "") {
    return kyselyCache.withSchema(schema);
  }
  return kyselyCache;
};

/**
 * @deprecated Use `createDuckKyselyQueryBuilder`, this name has a typo.
 */
export const createDuckKysekyQueryBuilder = createDuckKyselyQueryBuilder;

import type { SqlDatabase } from "@flowblade/core/datasource";
import type { DialectAdapter } from "kysely";

/**
 * The database of a Kysely instance, undefined when it can't be told (ie: a
 * custom dialect). From what the adapter supports: the class names are mangled
 * by the minifiers.
 *
 * @internal
 */
export const getKyselyDatabase = (
  adapter: Pick<
    DialectAdapter,
    "supportsOutput" | "supportsReturning" | "supportsTransactionalDdl"
  >
): SqlDatabase | undefined => {
  const { supportsOutput, supportsReturning, supportsTransactionalDdl } =
    adapter;
  if (supportsOutput === true) {
    return "mssql";
  }
  if (supportsReturning === true) {
    return supportsTransactionalDdl === true ? "postgres" : "sqlite";
  }
  return supportsReturning === false && supportsTransactionalDdl === false
    ? "mysql"
    : undefined;
};

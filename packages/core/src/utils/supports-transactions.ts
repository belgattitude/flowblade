import type { DatasourceInterface } from "../datasource/datasource.interface";
import type { TransactionalDatasourceInterface } from "../datasource/transaction.interface";

/**
 * Whether a datasource has transactions, to use them in a code that accepts any
 * datasource.
 *
 * @example
 * ```typescript
 * import { type DatasourceInterface, supportsTransactions } from "@flowblade/core";
 *
 * const save = async (ds: DatasourceInterface) => {
 *   if (!supportsTransactions(ds)) {
 *     throw new Error("This datasource has no transactions");
 *   }
 *   await ds.transactionOrThrow(async (tx) => {
 *     await tx.queryOrThrow(insertOrder);
 *     await tx.queryOrThrow(updateStock);
 *   });
 * };
 * ```
 */
export const supportsTransactions = <TDatasource extends DatasourceInterface>(
  datasource: TDatasource
): datasource is TDatasource & TransactionalDatasourceInterface =>
  // a custom datasource might not declare its features
  datasource.features?.transactions ??
  ("transaction" in datasource && typeof datasource.transaction === "function");

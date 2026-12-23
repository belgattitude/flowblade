import { describe, expect, expectTypeOf, it } from "vitest";

import type { DatasourceInterface } from "../datasource/datasource.interface";
import type { DatasourceFeatures } from "../datasource/features.interface";
import { supportsTransactions } from "./supports-transactions";

const createDatasource = (params: {
  transactions?: boolean;
  transaction?: unknown;
}): DatasourceInterface => {
  const { transactions, transaction } = params;
  return {
    ...(transactions === undefined
      ? {}
      : { features: { transactions } as DatasourceFeatures }),
    ...(transaction === undefined ? {} : { transaction }),
  } as unknown as DatasourceInterface;
};
const transaction = () => undefined;

describe(supportsTransactions, () => {
  it.for([
    ["declared", { transactions: true, transaction }, true],
    // ie: in a transaction callback, transactions can't be nested
    ["declared as unsupported", { transactions: false, transaction }, false],
    ["not declared, with the method", { transaction }, true],
    ["not declared, without the method", {}, false],
    ["not declared, not a method", { transaction: "yes" }, false],
  ] as const)("should tell when it's %s", ([, params, expected]) => {
    expect(supportsTransactions(createDatasource(params))).toBe(expected);
  });

  it("should give the type of the transaction methods", () => {
    const ds = createDatasource({ transactions: true, transaction });

    expectTypeOf(ds).not.toHaveProperty("transaction");

    if (supportsTransactions(ds)) {
      expectTypeOf(ds).toHaveProperty("transaction");
      expectTypeOf(ds).toHaveProperty("queryOrThrow");
    }
  });
});

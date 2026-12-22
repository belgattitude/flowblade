import { vi } from "vitest";

import type { DatabricksSession } from "../../src/datasource/databricks-datasource.ts";

type Row = Record<string, unknown>;

export type FakeOperationParams = {
  rows?: Row[];
  /** Rejects `fetchAll()` and the stream with this error */
  fetchError?: unknown;
  /** Resolves `fetchAll()` only when called (to abort in the meantime) */
  fetchGate?: Promise<unknown>;
  /** Rejects `close()` with this error */
  closeError?: unknown;
};

/**
 * A statement of a fake Databricks session: the methods the datasource uses,
 * recorded with vi.fn.
 */
export const createFakeOperation = ({
  rows = [],
  fetchError,
  fetchGate,
  closeError,
}: FakeOperationParams = {}) => {
  return {
    fetchAll: vi.fn(async () => {
      await fetchGate;
      if (fetchError !== undefined) {
        throw fetchError;
      }
      return rows;
    }),
    iterateRows: vi.fn((_options?: { maxRows?: number }) =>
      (async function* iterateRows() {
        await fetchGate;
        for (const row of rows) {
          yield row;
        }
        if (fetchError !== undefined) {
          throw fetchError;
        }
      })()
    ),
    cancel: vi.fn(async () => {
      return {};
    }),
    close: vi.fn(async () => {
      if (closeError !== undefined) {
        throw closeError;
      }
      return {};
    }),
  };
};

export type FakeOperation = ReturnType<typeof createFakeOperation>;

/**
 * A Databricks session returning the given operation (or rejecting with
 * `executeError`), `executeStatement` records its calls.
 */
export const createFakeSession = (
  operation: FakeOperation = createFakeOperation(),
  executeError?: unknown
) => {
  const executeStatement = vi.fn(async (_sql: string, _options?: unknown) => {
    if (executeError !== undefined) {
      throw executeError;
    }
    return operation;
  });
  return {
    operation,
    executeStatement,
    session: { executeStatement } as unknown as DatabricksSession,
  };
};

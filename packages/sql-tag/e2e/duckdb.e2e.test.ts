import { DuckDBInstance, type DuckDBValue } from "@duckdb/node-api";
import { describe, expect, it } from "vitest";

import { sql } from "../src";
import { defineDialectTests } from "./utils/define-dialect-tests";

const connect = async () => {
  const instance = await DuckDBInstance.create(":memory:");
  const connection = await instance.connect();
  return {
    run: async (text: string, values: unknown[]) => {
      const result = await connection.runAndReadAll(
        text,
        values as DuckDBValue[]
      );
      return result.getRowObjects();
    },
    close: () => {
      connection.closeSync();
      instance.closeSync();
    },
  };
};

defineDialectTests({ dialect: "duckdb", isLikeCaseSensitive: true, connect });

describe("duckdb specific", () => {
  it("should write numbers where a parameter is refused", async () => {
    const { run, close } = await connect();
    try {
      const query = sql`
        SELECT (1.239::DECIMAL(${sql.number(10)}, ${sql.number(2)}))::VARCHAR AS price
        FROM range(10) USING SAMPLE ${sql.number(1)} ROWS
      `.compile({ dialect: "duckdb" });

      await expect(run(query.sql, query.values)).resolves.toStrictEqual([
        { price: "1.24" },
      ]);
    } finally {
      close();
    }
  });
});

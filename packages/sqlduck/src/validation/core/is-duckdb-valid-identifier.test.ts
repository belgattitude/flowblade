import * as v from "valibot";
import { describe, expect } from "vitest";

import { createDuckTest } from "#tests/utils/duck-test.ts";

import { duckIdentifierValibotSchema } from "../valibot/duck-identifier-valibot-schema.ts";
import { duckIdentifierZodSchema } from "../zod/duck-identifier-zod-schema.ts";
import { duckReservedKeywords } from "./duck-reserved-keywords.ts";
import { isDuckdbValidIdentifier } from "./is-duckdb-valid-identifier.ts";

const it = createDuckTest({ threads: 1 });

describe("duckReservedKeywords", () => {
  it("has the keywords this version of DuckDB refuses without quotes", async ({
    conn,
  }) => {
    const reader = await conn.runAndReadAll(
      "SELECT DISTINCT upper(keyword_name) AS name FROM duckdb_keywords() ORDER BY name"
    );
    const refused: string[] = [];
    for (const [name] of reader.getRowsJS()) {
      if (typeof name !== "string") {
        continue;
      }
      try {
        // oxlint-disable-next-line no-await-in-loop -- on a single connection
        await conn.run(`CREATE TEMP TABLE ${name} (id INTEGER)`);
      } catch {
        refused.push(name);
      }
    }

    expect([...duckReservedKeywords].toSorted()).toStrictEqual(
      refused.toSorted()
    );
  });
});

describe("the validation of an identifier", () => {
  const validators = [
    ["isDuckdbValidIdentifier", isDuckdbValidIdentifier],
    ["zod", (name: string) => duckIdentifierZodSchema.safeParse(name).success],
    ["valibot", (name: string) => v.is(duckIdentifierValibotSchema, name)],
  ] as const;

  it.for(validators)(
    "refuses the reserved keywords whatever their case (%s)",
    ([_name, isValid]) => {
      const names = ["ORDER", "order", "Order", "show", "full"];

      expect(names.filter(isValid)).toStrictEqual([]);
    }
  );

  it.for(validators)(
    "accepts the keywords that need no quotes (%s)",
    ([_name, isValid]) => {
      const names = ["row", "current_date", "exists", "orders", "_a1"];

      expect(names.filter(isValid)).toStrictEqual(names);
    }
  );

  it.for(validators)(
    "refuses the other characters (%s)",
    ([_name, isValid]) => {
      const names = ["", "1a", "my-db", "a b", 'a"b', "a.b"];

      expect(names.filter(isValid)).toStrictEqual([]);
    }
  );
});

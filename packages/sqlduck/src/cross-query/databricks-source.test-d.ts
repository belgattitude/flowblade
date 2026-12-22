import type { DuckdbDatasource } from "@flowblade/source-duckdb";
import type { KyselyDatasource } from "@flowblade/source-kysely";
import { sql } from "@flowblade/sql-tag";
import { describe, expectTypeOf, it } from "vitest";
import * as z from "zod";

import { zodCodecs } from "../utils/zod-codecs.ts";
import {
  type DatabricksDatasourceLike,
  databricksSource,
} from "./databricks-source.ts";
import type { CrossQuerySource } from "./types.ts";

declare const ds: DatabricksDatasourceLike;
declare const dsDuck: DuckdbDatasource;
declare const dsKysely: KyselyDatasource<unknown>;

const query = sql<{ id: number; name: string | null }>`SELECT id, name FROM t`;

describe("databricksSource", () => {
  it("checks the schema against the row type of the query", () => {
    const source = databricksSource(ds, {
      query,
      schema: z.strictObject({ id: z.int32(), name: z.string().nullable() }),
    });

    expectTypeOf(source).toEqualTypeOf<
      CrossQuerySource<{ id: number; name: string | null }>
    >();

    databricksSource(ds, {
      query,
      // @ts-expect-error id is a number
      schema: z.strictObject({ id: z.string(), name: z.string().nullable() }),
    });
    databricksSource(ds, {
      query,
      // @ts-expect-error name is missing
      schema: z.strictObject({ id: z.int32() }),
    });
  });

  it("accepts a codec for the dates, the rows have its output", () => {
    const source = databricksSource(ds, {
      query: sql<{ day: Date }>`SELECT day FROM t`,
      schema: z.strictObject({ day: zodCodecs.dateToString }),
    });

    expectTypeOf(source).toEqualTypeOf<CrossQuerySource<{ day: string }>>();
  });

  it("uses the schema when the query has no row type", () => {
    const source = databricksSource(ds, {
      query: sql`SELECT id FROM t`,
      schema: z.strictObject({ id: z.int32() }),
    });

    expectTypeOf(source).toEqualTypeOf<CrossQuerySource<{ id: number }>>();
  });

  it("refuses the other datasources", () => {
    const params = {
      query,
      schema: z.strictObject({ id: z.int32(), name: z.string().nullable() }),
    };
    // @ts-expect-error not a databricks datasource
    databricksSource(dsDuck, params);
    // @ts-expect-error not a databricks datasource
    databricksSource(dsKysely, params);
  });
});

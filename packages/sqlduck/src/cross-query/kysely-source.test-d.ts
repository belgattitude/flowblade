import type { DatasourceInterface } from "@flowblade/core";
import type { Kysely } from "kysely";
import { describe, it } from "vitest";
import * as z from "zod";

import { kyselySource } from "./kysely-source.ts";

type PgDB = { user: { id: number; name: string } };
declare const dsPg: DatasourceInterface & { queryBuilder: Kysely<PgDB> };

describe("kyselySource", () => {
  it("checks the schema against the query rows", () => {
    kyselySource(dsPg, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    });
    kyselySource(dsPg, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      // @ts-expect-error id is a number
      schema: z.strictObject({ id: z.string(), name: z.string() }),
    });
    kyselySource(dsPg, {
      // @ts-expect-error unknown table
      // oxlint-disable-next-line typescript/no-unsafe-return -- the unknown table is the point
      query: (qb) => qb.selectFrom("order").select(["id"]),
      schema: z.strictObject({ id: z.int32() }),
    });
  });
});

import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import * as v from "valibot";

import { demoCrossQueryRepo } from "@/server/config/cross-query.config";

const app = new Hono();

const spanSchema = v.variant("type", [
  v.object({
    type: v.literal("materialization"),
    alias: v.optional(v.string()),
    affectedRows: v.number(),
    ddl: v.string(),
    origin: v.optional(
      v.picklist(["loaded", "cache-miss", "cache-hit", "cache-shared"])
    ),
    sourceDatabase: v.optional(v.string()),
    tableName: v.string(),
    timeMs: v.number(),
  }),
  v.object({
    type: v.literal("sql"),
    affectedRows: v.number(),
    params: v.array(v.unknown()),
    sql: v.string(),
    timeMs: v.number(),
  }),
  v.object({
    type: v.literal("cross-query:cleanup"),
    affectedRows: v.number(),
    timeMs: v.number(),
  }),
]);

const categoryPathsResponseSchema = v.object({
  data: v.optional(
    v.array(
      v.object({
        brandCount: v.number(),
        depth: v.number(),
        id: v.number(),
        name: v.string(),
        path: v.string(),
      })
    )
  ),
  error: v.optional(v.string()),
  meta: v.object({
    count: v.optional(v.number()),
    name: v.optional(v.string()),
    spans: v.optional(v.array(spanSchema)),
  }),
});

app.get(
  "/category-paths",
  describeRoute({
    description:
      "Postgres categories and brands, materialized in DuckDB and queried together",
    tags: ["cross-query"],
    responses: {
      200: {
        content: {
          "application/json": {
            schema: resolver(categoryPathsResponseSchema),
          },
        },
        description: "Successful response",
      },
    },
  }),
  async (c) => {
    const result = await demoCrossQueryRepo.categoryPaths();
    return c.json({
      data: result.data,
      error: result.error?.message,
      meta: result.meta,
    });
  }
);

const productsResponseSchema = v.object({
  data: v.optional(
    v.array(
      v.object({
        brand: v.nullable(v.string()),
        category: v.nullable(v.string()),
        categoryPath: v.nullable(v.string()),
        categoryId: v.nullable(v.number()),
        code: v.nullable(v.string()),
        id: v.number(),
        name: v.string(),
      })
    )
  ),
  error: v.optional(v.string()),
  meta: categoryPathsResponseSchema.entries.meta,
});

app.get(
  "/products",
  describeRoute({
    description:
      "Postgres products with their brand and category, joined in DuckDB",
    tags: ["cross-query"],
    responses: {
      200: {
        content: {
          "application/json": { schema: resolver(productsResponseSchema) },
        },
        description: "Successful response",
      },
    },
  }),
  async (c) => {
    const result = await demoCrossQueryRepo.products();
    return c.json({
      data: result.data,
      error: result.error?.message,
      meta: result.meta,
    });
  }
);

export { app as demoCrossQueryRouter };

---
"@flowblade/sqlduck": patch
---

Deprecate `withMaterializedKyselyQuery` in favor of `CrossDatabase` (`@flowblade/sqlduck/cross-database`), which supports several sources, any flowblade datasource, file storage, a streaming variant, and reports aborts as `ABORTED`. The function keeps working. Its default materialization changed, see the `strategy` changeset (2,048 rows per chunk and a flush every 204,800 rows when `strategy` is omitted, `strategy` keeps the previous 1,024 and 102,400).

```typescript
// Before
const result = await withMaterializedKyselyQuery({
  duckConn: conn,
  database: "scratch",
  table: new KyselyQueryWithZodSchema({
    query: db.selectFrom("user").select(["id", "name"]),
    schema: z.strictObject({ id: z.int32(), name: z.string() }),
  }),
  query: ({ dsDuck, table }) =>
    dsDuck.query(sql`SELECT * FROM ${sql.raw(table.getFullName())}`),
});

// After
const dsSource = new KyselyDatasource<DB>({ connection: db });
const cross = new CrossDatabase({
  duckdb: conn,
  storage: { database: "scratch" },
});
const result = await cross.query({
  sources: {
    users: kyselySource(dsSource, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    }),
  },
  query: ({ dsDuck, ref }) => dsDuck.query(sql`SELECT * FROM ${ref.users}`),
});
```

---
"@flowblade/sqlduck": minor
---

feat(sqlduck): export a query to a DuckDB table with `QueryExporter.toTable()` (#1665)

```typescript
const exported = await exporter.toTable({
  source: statement, // a CrossQuery statement, a Kysely query, or `sql`
  table: new Table({ name: "totals", database: "reporting" }), // an attached database, optional
  mode: "createOrReplace", // create (default), createIfNotExists or append
});
```

The rows never go through JavaScript, and a failed or aborted export writes nothing.

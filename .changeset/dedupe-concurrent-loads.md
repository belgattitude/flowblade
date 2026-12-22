---
"@flowblade/core": minor
"@flowblade/sqlduck": minor
---

feat(sqlduck): `dedupeConcurrentLoads` option of `CrossQuery`

Identical source queries run only once when several calls need them at the same time (same datasource instance, SQL, parameters and schema). The other calls wait for the load and use its table, reported with `origin: "deduped"` in the meta. Nothing is kept afterwards, and it's off by default.

```typescript
const cross = new CrossQuery({ duckdb, dedupeConcurrentLoads: true });

// the source queries run once
await Promise.all([cross.query(statement), cross.query(statement)]);
```

Fix: cached sources with the same query but schemas that only differ by a type JSON Schema doesn't have (`z.date()`, `z.bigint()`) no longer share a table.

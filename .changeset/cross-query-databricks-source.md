---
"@flowblade/sqlduck": minor
---

feat(sqlduck): `databricksSource`, Databricks queries as `CrossQuery` sources

Join a query of a `DatabricksDatasource` with the other databases, in DuckDB. The cache, `dedupeConcurrentLoads`, aborts and exports work like with `kyselySource`.

```typescript
import { databricksSource } from "@flowblade/sqlduck/cross-query";

const sales = databricksSource(dsDatabricks, {
  query: sql<{ user_id: number; total: number }>`
    SELECT user_id, sum(amount) AS total FROM main.shop.sales GROUP BY user_id`,
  schema: z.strictObject({ user_id: z.int32(), total: z.float64() }),
});
```

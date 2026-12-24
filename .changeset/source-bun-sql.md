---
"@flowblade/source-bun-sql": minor
---

New `@flowblade/source-bun-sql` package: a datasource on [`Bun.sql`](https://bun.com/docs/runtime/sql), the SQL client built into Bun, for Postgres and SQLite in memory

```typescript
import { SQL } from "bun";
import { BunSqlDatasource, sql } from "@flowblade/source-bun-sql";

const ds = new BunSqlDatasource({
  connection: new SQL(process.env.DATABASE_URL!),
});
const { data, error, meta } = await ds.query(
  sql<{ id: number }>`SELECT id FROM product WHERE brand = ${brand}`
);
```

It has the queries, transactions, savepoints, retries and timeouts of the other datasources, and `meta.columnModel` on Postgres. It needs Bun 1.5 or newer. `stream()` throws, until `Bun.sql` can read the rows one at a time.

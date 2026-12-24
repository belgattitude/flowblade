---
"@flowblade/source-bun-sql": minor
---

New `@flowblade/source-bun-sql` package: a datasource on [`Bun.sql`](https://bun.com/docs/runtime/sql), the SQL client built into Bun, for Postgres and SQLite in memory

```typescript
import { BunSqlDatasource, sql } from "@flowblade/source-bun-sql";
import { SQL } from "bun";

const ds = new BunSqlDatasource({
  connection: new SQL(process.env.DATABASE_URL!),
});
const { data, error, meta } = await ds.query(
  sql<{ id: number }>`SELECT id FROM product WHERE brand = ${brand}`
);
```

It has the queries, transactions, savepoints, retries and timeouts of the other datasources, and `meta.columnModel` on Postgres. It needs Bun 1.5 or newer.

Experimental: the API may change in a minor release, until `Bun.sql` can read a result in parts ([oven-sh/bun#51421](https://github.com/oven-sh/bun/issues/51421), [oven-sh/bun#17181](https://github.com/oven-sh/bun/issues/17181)). `stream()` throws until then.

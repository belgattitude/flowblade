---
"@flowblade/source-duckdb": minor
---

New `exclusive` option of `withConnectionLock()`, for a cleanup that DuckDB refuses while a stream is being read, or in a transaction in which a query has failed

It waits for the end of the streams, and of the transaction it's called in, then runs before the next queries on the connection:

```typescript
import { withConnectionLock } from "@flowblade/source-duckdb/connection";

void withConnectionLock(
  conn,
  async () => {
    await conn.run("RESET SESSION default_order");
  },
  { exclusive: true }
);
```

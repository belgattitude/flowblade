---
"@flowblade/sqlduck": minor
---

`withMaterializedKyselyQuery` and `QueryExporter` accept any load `strategy` for the temporary table of a Kysely source, and use the default `ChunkAppenderStrategy` options.

```typescript
import { NativeChunkAppenderStrategy } from "@flowblade/sqlduck/loader";

// QueryExporter: Kysely source
await exporter.toFile({
  source: new KyselyQueryWithZodSchema({ query, schema }),
  format: { type: "parquet" },
  file: "/data/exports/users.parquet",
  materialization: {
    database: "scratch",
    // Any LoadStrategy, the query is streamed with its chunkSize
    strategy: new NativeChunkAppenderStrategy(),
  },
});

// withMaterializedKyselyQuery
await withMaterializedKyselyQuery({
  duckConn,
  table,
  strategy: new NativeChunkAppenderStrategy(),
  query: ({ dsDuck, table }) =>
    dsDuck.query(sql`SELECT * FROM ${sql.raw(table.getFullName())}`),
});
```

**Behavior change**: without `strategy`, the materialization used a `ChunkAppenderStrategy` of 1024 rows per chunk (flush every 102,400 rows). It is now `new ChunkAppenderStrategy()`: 2048 rows per chunk, flushed every 204,800 rows. Nothing to do, unless you relied on the chunk size of the Kysely stream: pass `strategy: new ChunkAppenderStrategy({ chunkSize: 1024, flushEveryRows: 102_400 })` to keep the previous behavior.

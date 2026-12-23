---
"@flowblade/source-duckdb": minor
---

feat: `maxQueueSize` option of `DuckdbConnectionManager`, the maximum number of calls waiting for a connection

```typescript
const manager = new DuckdbConnectionManager({
  instance,
  maxConnections: 2,
  maxQueueSize: 100, // 2 running, 100 waiting, the next one is refused
});

const { data, error } = await ds.query(query);
if (error?.cause instanceof DuckdbQueueFullError) {
  return new Response("Too busy", { status: 503 });
}
```

Without it, nothing changes: the queue has no limit (`Infinity`). A refused call fails right away with a `DuckdbQueueFullError` as `cause`, rather than after `acquireTimeoutMs`, and never runs later.

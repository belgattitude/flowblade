---
"@flowblade/sqlduck": minor
---

`DuckTableLoader` can compress in-memory tables: a loaded in-memory table is kept uncompressed until a checkpoint. It is opt-in (the default is unchanged: file databases are checkpointed, in-memory ones are not), with `checkpoint: { onComplete: true }` on a load or `defaultCheckpoint` on the loader for every load. It costs about 30 ms plus 25 ms per million rows and gives a 2x smaller table on mixed data (10x on repetitive data), see the loader guide.

```typescript
const loader = new DuckTableLoader({
  conn,
  defaultCheckpoint: { onComplete: true },
});
```

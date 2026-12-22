---
"@flowblade/sqlduck": minor
---

feat(sqlduck): release the resources of slow, stalled or unread streams and exports

- `CrossQuery.stream()`: when the consumer takes more than `idleTimeoutMs` between two reads (**60 seconds by default**), the stream is closed, its temporary tables are dropped and the next read throws a `QErrors.Aborted`. An abort (`signal`, `timeout`, `close()`) now also releases a stream that isn't being read. Raise `idleTimeoutMs` if processing a row can take longer, `Infinity` disables it. In a transaction, a stream ended this way prevents the commit, like any failed query.
- `QueryExporter.toResponse()`: `maxStreamTimeMs`, the maximum time to read the whole response (**30 minutes by default**), for the clients reading very slowly without stopping.
- `QueryExporter`: the `directory` of the temporary files of `toResponse()` can be set in the constructor, `defaultOptions: { toResponse: { directory } }`.
- `idleTimeoutMs` and `maxStreamTimeMs` can be set once in the constructors: `new CrossQuery({ defaultOptions: { stream } })` and `new QueryExporter({ defaultOptions: { toResponse } })`.
- `QueryExporter`: `timeout` option for the export query, its `source` included. It replaces the default timeouts of the datasources of the `source`.

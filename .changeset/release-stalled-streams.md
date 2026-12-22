---
"@flowblade/sqlduck": minor
---

feat(sqlduck): release the resources of slow, stalled or unread streams and exports

- `CrossQuery.stream()`: when the consumer takes more than `idleTimeoutMs` between two reads (**60 seconds by default**), the stream is closed, its temporary tables are dropped and the next read throws a `QErrors.Aborted`. An abort (`signal`, `timeout`, `close()`) now also releases a stream that isn't being read. Raise `idleTimeoutMs` if processing a row can take longer, `Infinity` disables it.
- `QueryExporter.toResponse()`: `maxStreamTimeMs`, the maximum time to read the whole response (**1 hour by default**), for the clients reading very slowly without stopping.
- `QueryExporter`: `timeout` option for the export query, its `source` included. It replaces the default timeouts of the datasources of the `source`.

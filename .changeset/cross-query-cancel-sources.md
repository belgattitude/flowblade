---
"@flowblade/source-kysely": minor
"@flowblade/sqlduck": minor
---

feat: cancel the queries of the other sources on the database when a `CrossQuery` source fails

- `@flowblade/source-kysely`: `stream()` supports `inflightQueryAbortStrategy`, per call or with `defaultOptions.stream` (defaults to the `query` one). With `"cancel query"`, an aborted stream no longer runs on the database until its next chunk. With MySQL, set the `controlConnection` of its dialect: without it, the cancellation needs a free connection of the pool. If you already set it in `defaultOptions.query`, it now applies to the streams, also in a transaction: with Postgres, a cancelled stream fails its transaction, like a cancelled query.
- `@flowblade/sqlduck`: `kyselySource` cancels its query on the database when another source fails, on an abort and on `close()`. In a transaction, it only stops waiting, whatever the default of the datasource: a cancelled query would fail the transaction. The `inflightQueryAbortStrategy` of the `kyselySource` always wins, set it to `"ignore query"` for the previous behavior. The other sources are aborted with an explicit reason (`Source 'orders' failed`).

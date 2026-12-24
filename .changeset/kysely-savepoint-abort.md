---
"@flowblade/source-kysely": patch
---

Fix `tx.savepoint()` ignoring the `signal` of its transaction while it waits for the connection

In the loop of a `tx.stream()`, the savepoint waits for the end of the stream. The transaction never ended, even aborted, and kept its connection. It now fails with `ABORTED` and is rolled back.

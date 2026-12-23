---
"@flowblade/source-duckdb": minor
---

`await using manager = new DuckdbConnectionManager({ instance })` closes the manager at the end of the block

The queries of the manager still running have its `closeGracePeriodMs` to end, like with `close()`, then they are aborted. With `using instance = await DuckDBInstance.create()`, and `await using cross = new CrossQuery(...)`, everything is closed in the right order, also when something throws. `cross` is closed first, and aborts its running calls right away: await them before the end of the block. Node.js 22 needs a compilation for this syntax: `close()` in a `finally` does the same.

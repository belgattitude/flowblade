---
"@flowblade/source-duckdb": minor
---

`await using manager = new DuckdbConnectionManager({ instance })` closes the manager at the end of the block

What is still running has its `closeGracePeriodMs` to end, like with `close()`. With `using instance = await DuckDBInstance.create()`, and `await using cross = new CrossQuery(...)`, everything is closed in the right order, also when something throws. Node.js 22 needs a compilation for this syntax: `close()` in a `finally` does the same.

---
"@flowblade/source-duckdb": patch
---

Fix the column model of a result with a `__proto__` column on Deno: the model left the column out while Deno's row objects contain the key. The model now follows the runtime (Node and Bun ignore the assignment, Deno creates the key).

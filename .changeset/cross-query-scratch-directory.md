---
"@flowblade/sqlduck": minor
---

`CrossQuery` can load its sources in temporary databases on disk: `storage: { directory: "/data/scratch" }`

Each table has its own database, removed with it: no file to clean up, and several processes can use the same directory. On Linux and macOS, nothing is left on disk after a crash either, unless the filesystem refuses to delete a file in use.

- `storage: { file }` is deprecated, use `directory` instead. It works until the next major version.
- `await using cross = new CrossQuery(...)` closes it at the end of the block.

---
"@flowblade/sqlduck": minor
---

`CrossQuery` cleans its `storage: { directory }` after a crash

- Before its first load, it deletes the files that a crash left, when they are older than a minute. Change it with `cleanOlderThan`, ie: on a network drive. `cleanScratchDirectory("/data/scratch")` does the same by hand.
- On Windows, the files are deleted while DuckDB uses them, like on Linux and macOS: no data is left after a crash.
- When the filesystem refuses to delete a file in use, `close()` tries again for up to 1.5 seconds.

---
"@flowblade/core": patch
---

`runTransaction()` / `runSavepoint()`: a conflict (ie: deadlock) reported with `onQueryFailed` now wins over an earlier failure, including one reported while the `rollback` hook waits for the queries still running, so it is retried even when the query was aborted before the driver reported it.

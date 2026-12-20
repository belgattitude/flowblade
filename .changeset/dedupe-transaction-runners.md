---
"@flowblade/core": patch
---

Internal: `runTransaction()` and `runSavepoint()` share their query tracking (spans, failed query, running queries) and error construction. No behavior change.

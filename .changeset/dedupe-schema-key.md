---
"@flowblade/sqlduck": patch
---

fix(sqlduck): a `CrossQuery` call no longer gets the error of the invalid schema of another one

With `dedupeConcurrentLoads` or `cache`, a source with a schema that can't create a table (ie: a `z.date()` marked as `VARIANT`) could share its failed load with a valid source running the same query at the same time.

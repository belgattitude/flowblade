---
"@flowblade/sqlduck": patch
---

Faster UUID column writing in `NativeChunkAppenderStrategy` (about 40% on the UUID writer, 7% on a mixed 10-column chunk with bun): the int128 range check compares against constants instead of allocating BigInts.

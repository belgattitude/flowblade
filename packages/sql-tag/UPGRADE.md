# Upgrade guide: @flowblade/sql-tag

Breaking changes and how to migrate, by version. See the [CHANGELOG](./CHANGELOG.md) for all changes.

## Unreleased

> **Note**: `sql-template-tag` is replaced by our own implementation. Queries written with `sql`, `sql.join`, `sql.bulk`, `sql.if`, `sql.raw` and `sql.empty` don't change: `.sql`, `.text`, `.statement` and `.values` give the same output. The changes below affect code relying on the `sql-template-tag` class behind a query.

### Upgrade the Flowblade packages together

A fragment created by an older `@flowblade/sql-tag` is not recognized by this version, nor the opposite: it is bound as a parameter (`FROM $1`) instead of being inlined.

**Migrate**: upgrade `@flowblade/sql-tag`, `@flowblade/sql-tag-format`, `@flowblade/source-duckdb`, `@flowblade/source-databricks-sql` and `@flowblade/sqlduck` at the same time, and check that a single version of `@flowblade/sql-tag` is installed (ie: `pnpm why @flowblade/sql-tag`).

### Fragments of `sql-template-tag` can't be mixed with `sql`

**No error is thrown**: a fragment created with `sql-template-tag` is now bound as a parameter. The opposite is true too, for a library that expects the `Sql` class of `sql-template-tag`.

**Migrate**: use the helpers of `sql`.

```typescript
// Before
import { join, raw } from "sql-template-tag";
sql`SELECT * FROM ${raw("users")} WHERE id IN (${join(ids)})`;

// After
sql`SELECT * FROM ${sql.raw("users")} WHERE id IN (${sql.join(ids)})`;
```

### `SqlTag` is not the `Sql` class any more

| Before | After |
| --- | --- |
| `query instanceof Sql` | Not supported |
| `query.strings` | Removed, use `query.compile({ dialect }).sql` |
| `query.inspect()` | Removed, use `query.compile({ dialect })` |
| `Object.keys(query)` | Empty: `values` is a getter, not an own property |
| `{ ...query }` | Without `sql`, `text`, `values` and `compile()`. The internal parts are copied, with the values |
| `JSON.stringify(query)` | `{}`, it was `{"values":[...],"strings":[...]}` |

**No error is thrown** for the last three. **Migrate**: log, copy or serialize the compiled query.

```typescript
// Before
logger.debug(JSON.stringify(query));

// After
logger.debug(JSON.stringify(query.compile({ dialect: "duckdb" })));
```

### `query.values` is a new array on each access

Changing it doesn't change the query any more (no error is thrown), and `query.values === query.values` is false.

**Migrate**: compose a new query, or change the array you read.

```typescript
// Before
query.values.push(limit);

// After
const values = [...query.values, limit];
```

### Stricter inputs

These throw a `TypeError`:

- a function or a symbol as a value (it was sent to the driver),
- an array containing fragments (it was bound as one parameter): use `sql.join(fragments)`,
- `sql` called as a function with a string or a plain array. It must be used as a template tag, or receive a `TemplateStringsArray` (with its `raw` property).

The messages of the errors thrown by an empty `sql.join` or `sql.bulk`, and by rows of different lengths, have changed. They are still `TypeError`s.

### Bundle size

About 2.8 kB instead of 0.9 kB (minified and compressed).

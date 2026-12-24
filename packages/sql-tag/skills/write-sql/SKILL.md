---
name: write-sql
description: >
  Use when writing SQL in TypeScript with the sql template tag of @flowblade/sql-tag, also exported by @flowblade/source-duckdb, source-databricks-sql and source-bun-sql: parameters, IN lists, optional filters, sorting chosen by a user, LIKE search, dynamic table or column names, INSERT and UPDATE from objects, bulk inserts, composing queries, preventing SQL injection, or compile() for Postgres, MySQL, SQL Server, Oracle, Snowflake or SQLite clients. Not for the sql tag of Kysely, Drizzle or Bun.
license: MIT
metadata:
  purpose: "Write parameterized and composable SQL with the sql template tag."
  type: core
  library: "@flowblade/sql-tag"
sources:
  - belgattitude/flowblade:docs/content/docs/core/sql-tag.mdx
  - belgattitude/flowblade:packages/sql-tag/src/**
---

# Write SQL with the `sql` tag

Each `${}` becomes a parameter, never a text in the SQL. The tag builds a query, it doesn't run it.

```typescript
import { sql } from "@flowblade/sql-tag";

const params = { country: "BE", names: ["Ada", "Alan"] };

const query = sql<{ id: number; name: string }>`
  SELECT id, name FROM users
  WHERE country = ${params.country}
  AND ${sql.in(sql`name`, params.names)}
`;

// for a client that isn't a flowblade datasource, ie: node-postgres
const { sql: text, values } = query.compile({ dialect: "postgres" });
// text:   SELECT id, name FROM users WHERE country = $1 AND name IN ($2, $3)
// values: ["BE", "Ada", "Alan"]
```

- The DuckDB, Databricks SQL and Bun.sql datasources take the query directly, `ds.query(query)`, and export `sql` too. Kysely and Knex have their own query builders.
- The type parameter describes **one row**, not the array. Nothing checks it against the database.
- Dialects: `databricks`, `duckdb`, `mysql`, `oracle`, `postgres`, `snowflake`, `sqlite`, `sqlserver`.

## Find a helper

| To write | Use |
| --- | --- |
| A value | `${value}` |
| A list | `${sql.in(sql`id`, ids)}`, `sql.notIn` |
| Another query, or a part of one | `${query}` |
| The name of a table or a column | `${sql.identifier("main", "users")}` |
| Optional filters | `sql.where([...])`, or `sql.and`, `sql.or` after a mandatory one |
| Optional joins | `sql.fragments([...])` |
| Another optional part | `sql.if(condition, () => sql`...`)` |
| A sort or groups | `sql.orderBy([...])`, `sql.groupBy([...])` |
| A text search | `name ${sql.like({ contains: search })}` |
| An insert or an update | `sql.insert(rows, columns)`, `sql.set(row, columns)`, `sql.bulk(arrays)` |
| A number where a parameter is refused | `sql.number(10)` |

## Optional filters and sort

```typescript
import { sql, type SortItem } from "@flowblade/sql-tag";

const sortColumns = { name: sql`name`, newest: sql`created_at` };

type Search = {
  tenantId: number;
  name?: string;
  ids?: number[];
  sort: SortItem<keyof typeof sortColumns>[];
  limit: number;
};

export const searchUsers = ({ tenantId, name, ids, sort, limit }: Search) =>
  sql<{ id: number; name: string }>`
    SELECT id, name FROM users
    WHERE tenant_id = ${tenantId}
    AND ${sql.and([
      name !== undefined && sql`name ${sql.like({ contains: name })}`,
      ids !== undefined && sql.in(sql`id`, ids),
    ])}
    ${sql.orderBy(sort, sortColumns)}
    LIMIT ${limit}
  `;

searchUsers({
  tenantId: 1,
  sort: [{ by: "newest", direction: "desc" }],
  limit: 20,
});
```

- The filters that are `false`, `null` or `undefined` are skipped. When none is left, `sql.where` writes nothing and `sql.and` writes `1 = 1`.
- With a list of allowed columns, `sql.orderBy` throws on an unknown name: a name received from a request is never written in the SQL.
- `sql.in` with an empty list matches no row. Don't skip the filter then: the query would return every row.

## Insert and update

```typescript
import { sql } from "@flowblade/sql-tag";

const users = [
  { name: "Ada", age: 36 },
  { name: "Alan", age: 41 },
];

sql`INSERT INTO users ${sql.insert(users, ["name", "age"])}`;
// INSERT INTO users ("name", "age") VALUES ($1, $2), ($3, $4)

sql`UPDATE users SET ${sql.set({ age: 37, seen_at: sql`now()` }, ["age", "seen_at"])} WHERE id = ${1}`;
// UPDATE users SET "age" = $1, "seen_at" = now() WHERE id = $2
```

The list of columns is required: an unexpected key of an object is never written. For thousands of rows, split the insert, as databases limit the number of parameters (65535 on Postgres). To load a DuckDB table, use `@flowblade/sqlduck`.

## Common mistakes

### CRITICAL: `sql.raw` with a user input

It writes the text as is. Use `${value}` for a value, `sql.identifier()` for a name, and check that the name is one you allow.

### CRITICAL: a mandatory condition in the optional list

Write the tenant or the owner in the query, not in `sql.where([...])`: a skipped filter matches more rows. In an `UPDATE` or a `DELETE`, an empty `sql.where` applies to **every row**.

### HIGH: quotes around a value

`'${name}'` or `'%${name}%'` sends the text `$1`. Write `${name}`, or `sql.like({ contains: name })`, which also escapes `%` and `_`.

### HIGH: a filter written with `&&` on a string or a number

`name && sql`...`` gives `""` or `0`, which throws. Write `name !== undefined && ...`.

### HIGH: a string where SQL is expected

`ORDER BY ${"name"}` sorts by a constant text. Give a fragment: `sql`name``.

### MEDIUM: `null` in `sql.in`

It throws, as `NOT IN (1, NULL)` never matches. Write `IS NULL` for it.

### MEDIUM: `query.sql` or `query.text` with an identifier

They don't know the dialect, so they throw with `sql.identifier`, `sql.insert` and `sql.set`. Use `compile({ dialect })`.

## When you upgrade the package

The package is in `0.x`: **a minor version can have breaking changes**. Read two files in `node_modules/@flowblade/sql-tag/`, for **every** version between the old and the new one:

- `UPGRADE.md`: the breaking changes, and how to migrate. A version without any isn't in it.
- `CHANGELOG.md`: all the changes, the newest first. It's long: only read the versions you need.

Some changes compile but behave differently, ie: a new default timeout: don't rely on the type check only. This skill describes the installed version: trust it over what you remember.

Reference: [SQL tag](https://flowblade.pages.dev/docs/core/sql-tag).

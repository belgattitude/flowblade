# @flowblade/sql-tag

Fast and lightweight ([~2.3kB](#bundle-size)) sql template tag, without dependencies.

[![npm](https://img.shields.io/npm/v/@flowblade/sql-tag?style=for-the-badge&label=Npm&labelColor=444&color=informational)](https://www.npmjs.com/package/@flowblade/sql-tag) [![changelog](https://img.shields.io/static/v1?label=&message=changelog&logo=github&style=for-the-badge&labelColor=444&color=informational)](https://github.com/belgattitude/flowblade/blob/main/packages/sql-tag/CHANGELOG.md) [![codecov](https://img.shields.io/codecov/c/github/belgattitude/flowblade?logo=codecov&label=Unit&flag=flowblade-sql-tag-unit&style=for-the-badge&labelColor=444)](https://app.codecov.io/gh/belgattitude/flowblade/tree/main/packages%2Fsql-tag) [![bundles](https://img.shields.io/static/v1?label=&message=esm@treeshake&logo=rolldown&style=for-the-badge&labelColor=444&color=informational)](https://github.com/belgattitude/flowblade/blob/main/packages/sql-tag/.size-limit.ts) [![node](https://img.shields.io/static/v1?label=Node&message=22.23%2b&logo=node.js&style=for-the-badge&labelColor=444&color=informational)](#compatibility) [![browserslist](https://img.shields.io/static/v1?label=Browser&message=%3E96%25&logo=googlechrome&style=for-the-badge&labelColor=444&color=informational)](#compatibility) [![size](https://img.shields.io/bundlephobia/minzip/@flowblade/sql-tag@latest?label=Max&style=for-the-badge&labelColor=444&color=informational)](https://bundlephobia.com/package/@flowblade/sql-tag@latest) [![downloads](https://img.shields.io/npm/dm/@flowblade/sql-tag?style=for-the-badge&labelColor=444)](https://www.npmjs.com/package/@flowblade/sql-tag) [![license](https://img.shields.io/npm/l/@flowblade/sql-tag?style=for-the-badge&labelColor=444)](https://github.com/belgattitude/flowblade/blob/main/LICENSE)

## Features

- 🛡️&nbsp; Values are always sent as parameters, never written in the SQL.
- 🤲&nbsp; Queries are [composable](#compose-queries), with helpers for [optional filters](#optional-filters), [searches](#search-a-text) and [inserts](#insert-and-update).
- 🗄️&nbsp; One query for [8 databases](#dialects): placeholders and quotes are chosen when it is [compiled](#run-the-query).
- 🦄&nbsp; The type of the rows travels with the query.
- 📐&nbsp; [~2.3kB](#bundle-size), without dependencies. Runs on [Node, Bun, Deno and browsers](#compatibility).

It builds queries, it doesn't run them: use it with a Flowblade datasource or with your own database client.

## Install

```bash
pnpm add @flowblade/sql-tag
```

> 🤖 Using a coding agent? This package ships a skill, see [Use with coding agents](https://flowblade.pages.dev/docs/coding-agents).

## Quick start

```typescript
import { sql } from "@flowblade/sql-tag";

const params = { country: "BE", names: ["Ada", "Alan"] };

const query = sql<{ id: number; name: string }>`
  SELECT id, name FROM users
  WHERE country = ${params.country}
  AND ${sql.in(sql`name`, params.names)}
`;

const { sql: text, values } = query.compile({ dialect: "postgres" });
// text:   SELECT id, name FROM users WHERE country = $1 AND name IN ($2, $3)
// values: ["BE", "Ada", "Alan"]
```

The type parameter describes a row of the result. It isn't checked against the database.

## Helpers

| Helper | Use it for |
| --- | --- |
| [`sql.in`, `sql.notIn`](#values-and-lists) | `IN` and `NOT IN`, with a list that can be empty |
| [`sql.join`](#values-and-lists) | Any other list of values or fragments |
| [`sql.identifier`](#tables-and-columns) | The name of a table or a column |
| [`sql.where`](#optional-filters) | A `WHERE` with optional filters |
| [`sql.and`, `sql.or`](#optional-filters) | Optional filters after a mandatory one, or nested |
| [`sql.orderBy`, `sql.groupBy`](#sort-and-group) | A sort, also chosen by a user, and groups |
| [`sql.fragments`](#optional-joins) | Optional joins, or other parts that follow each other |
| [`sql.if`, `sql.empty`](#other-optional-parts) | Another optional part, ie: `LIMIT` |
| [`sql.like`](#search-a-text) | A text typed by a user |
| [`sql.insert`, `sql.set`](#insert-and-update) | `INSERT` and `UPDATE` from objects |
| [`sql.bulk`](#insert-and-update) | Rows of values from arrays |
| [`sql.number`](#numbers) | A number where a parameter is refused, ie: `DECIMAL(10, 2)` |
| [`sql.raw`](#raw-sql) | SQL that can't be a parameter. ⚠️ Not escaped |

## Write a query

### Values and lists

Anything in `${}` is a value sent as a parameter, unless it is another `sql` query.

```typescript
import { sql } from "@flowblade/sql-tag";

const ids = [1, 2, 3];

sql`SELECT name FROM users WHERE active = ${true} AND ${sql.in(sql`id`, ids)}`;
// SELECT name FROM users WHERE active = $1 AND id IN ($2, $3, $4)
```

- An empty list is safe: `sql.in` matches no row (`1 = 0`), and `sql.notIn` every row (`1 = 1`). ⚠️ Don't skip the filter when the list is empty, it would return every row.
- `sql.in` throws if a value is `null` or `undefined`: `NOT IN (1, NULL)` never matches. Write `IS NULL` for them.
- `sql.join` writes any other list, ie: `coalesce(${sql.join([a, b])})`. It throws when the list is empty.
- An array written directly is sent as a single value, for the databases that accept it.
- `false` and `null` are values too: `active = ${false}` sends `false`.

### Compose queries

A query can be used in another one: as a subquery, a CTE, or a simple fragment. The parameters are renumbered.

```typescript
import { sql } from "@flowblade/sql-tag";

const bigCountries = (minUsers: number) =>
  sql`SELECT country FROM users GROUP BY country HAVING count(*) > ${minUsers}`;

sql`SELECT name FROM users WHERE active = ${true} AND country IN (${bigCountries(23)})`;
// SELECT name FROM users WHERE active = $1 AND country IN (SELECT country FROM users GROUP BY country HAVING count(*) > $2)
```

### Tables and columns

A name can't be sent as a parameter. `sql.identifier` quotes it for the database, and accepts 1 to 3 parts:

```typescript
import { sql } from "@flowblade/sql-tag";

sql.identifier("users"); // "users"
sql.identifier("main", "users"); // "main"."users"
sql.identifier("db", "main", "users"); // "db"."main"."users"
sql.identifier(["main", "users"]); // the same, from an array

sql`SELECT * FROM ${sql.identifier("main", "users")} WHERE id = ${1}`;
// SELECT * FROM "main"."users" WHERE id = $1
```

Quoting prevents injections, it doesn't check that a user may read the table: only accept the names you expect.

### Numbers

A number in `${}` is a parameter, like any value. Some places only accept a constant: `sql.number` writes it in the SQL.

```typescript
import { sql } from "@flowblade/sql-tag";

sql`SELECT price::DECIMAL(${sql.number(10)}, ${sql.number(2)}) FROM products`;
// SELECT price::DECIMAL(10, 2) FROM products

sql`SELECT TOP ${sql.number(10)} name FROM users`; // SQL Server
// SELECT TOP 10 name FROM users
```

It throws if the value isn't a finite number or a bigint, and parenthesizes a negative number. Prefer a parameter where it is accepted (ie: `LIMIT ${limit}`): with `sql.number`, each value makes a different query.

### Raw SQL

`sql.raw` writes a text as is. ⚠️ Never give it a user input.

```typescript
import { sql } from "@flowblade/sql-tag";

const joinType = "LEFT JOIN";

sql`SELECT u.name FROM users u ${sql.raw(joinType)} orders o ON o.user_id = u.id`;
// SELECT u.name FROM users u LEFT JOIN orders o ON o.user_id = u.id
```

## Conditionals

| For | Use |
| --- | --- |
| Filters that are all optional | `sql.where([...])`, without writing `WHERE` |
| Optional filters after a mandatory one | `AND ${sql.and([...])}` |
| Joins | [`sql.fragments([...])`](#optional-joins) |
| Another optional part, ie: `LIMIT` | `sql.if` |
| The sort and the groups | [`sql.orderBy` and `sql.groupBy`](#sort-and-group) |

### Optional filters

`sql.where` skips the filters that are `false`, `null`, `undefined` or empty, and combines the others with `AND`. When none is left, there is no `WHERE`.

```typescript
import { sql } from "@flowblade/sql-tag";

const getUsers = (params: { name?: string; minAge?: number }) => sql<{
  id: number;
}>`
  SELECT id FROM users
  ${sql.where([
    params.name !== undefined && sql`name = ${params.name}`,
    params.minAge !== undefined && sql`age >= ${params.minAge}`,
  ])}
`;

getUsers({ name: "Ada", minAge: 18 });
// SELECT id FROM users WHERE ((name = $1) AND (age >= $2))

getUsers({});
// SELECT id FROM users
```

Write the conditions explicitly (`!== undefined`, `!== ""`): `""` and `0` aren't skipped, they throw.

`sql.and` and `sql.or` don't write `WHERE`. Use them after a mandatory condition, or to nest filters:

```typescript
import { sql } from "@flowblade/sql-tag";

const getMembers = (tenantId: number, status?: string, search?: string) => sql`
  SELECT id FROM users
  WHERE tenant_id = ${tenantId}
  AND ${sql.and([
    status !== undefined && sql`status = ${status}`,
    search !== undefined &&
      sql.or([sql`name = ${search}`, sql`email = ${search}`]),
  ])}
`;
```

When no filter is left, `sql.and` renders `1 = 1` and `sql.or` throws.

⚠️ A skipped filter matches more rows. Write a mandatory condition (ie: the tenant) in the query, as above, not in the list. In an `UPDATE` or a `DELETE`, a `sql.where` without any filter applies to every row.

### Share filters

Share the list of filters, not the `WHERE` clause, and call `sql.where` once in the final query:

```typescript
import { sql } from "@flowblade/sql-tag";

const userFilters = (params: { name?: string; search?: string }) => [
  params.name !== undefined && sql`name = ${params.name}`,
  params.search !== undefined &&
    sql`email ${sql.like({ contains: params.search })}`,
];

const getActiveUsers = (params: { name?: string; search?: string }) => sql`
  SELECT id FROM users
  ${sql.where([...userFilters(params), sql`active = ${true}`])}
`;
```

A `WHERE` written twice isn't detected when the query is built, the database rejects it.

### Optional joins

`sql.fragments` skips the absent parts, as `sql.where` does, and writes the others on separate lines. When none is left, nothing is written.

```typescript
import { sql } from "@flowblade/sql-tag";

const getUsers = (params: { withCountry: boolean; minTotal?: number }) => sql`
  SELECT u.id FROM users u
  ${sql.fragments([
    params.withCountry && sql`JOIN countries c ON c.id = u.country_id`,
    params.minTotal !== undefined &&
      sql`JOIN orders o ON o.user_id = u.id AND o.total >= ${params.minTotal}`,
  ])}
`;

getUsers({ withCountry: true, minTotal: 100 });
// SELECT u.id FROM users u
// JOIN countries c ON c.id = u.country_id
// JOIN orders o ON o.user_id = u.id AND o.total >= $1

getUsers({ withCountry: false });
// SELECT u.id FROM users u
```

It only accepts fragments: a string throws. You write the joins, so `LEFT JOIN`, `LATERAL` or `CROSS APPLY` work too.

- A join, its columns and its filters must be present together: use the same condition for them.
- To only filter on another table, prefer `EXISTS (SELECT 1 FROM orders o WHERE ...)` in `sql.where`: a user with several orders isn't returned several times.
- Choose the type of a join with fragments: ``${required ? sql`JOIN` : sql`LEFT JOIN`} orders o ON ...``.

⚠️ A skipped `INNER JOIN` can return more rows. Write a join that restricts the access (ie: the tenant) in the query, not in the list.

### Other optional parts

```typescript
import { sql } from "@flowblade/sql-tag";

const getNames = (limit?: number) => sql`
  SELECT name FROM users
  ${sql.if(limit !== undefined, () => sql`LIMIT ${limit}`)}
`;
```

`sql.if` accepts a third parameter for the other case. A ternary works too, with `sql.empty` for nothing:

```typescript
import { sql } from "@flowblade/sql-tag";

const getNames = (limit?: number) => sql`
  SELECT name FROM users
  ${limit === undefined ? sql.empty : sql`LIMIT ${limit}`}
`;
```

### Sort and group

`sql.groupBy` and `sql.orderBy` skip the absent items, as `sql.where` does. When none is left, nothing is written.

```typescript
import { sql } from "@flowblade/sql-tag";

const getTotals = (byCity: boolean) => sql`
  SELECT country, ${sql.if(byCity, () => sql`city,`)} count(*) AS total
  FROM users
  ${sql.groupBy([sql`country`, byCity && sql`city`])}
  ${sql.orderBy([sql`total DESC`, sql`country`])}
`;

getTotals(false);
// SELECT country, count(*) AS total FROM users GROUP BY country ORDER BY total DESC, country
```

They only accept fragments. `ORDER BY ${"name"}` would sort by a constant text, not by the column.

When a user chooses the sort, give the allowed columns as second parameter:

```typescript
import { sql, type SortItem } from "@flowblade/sql-tag";

const columns = { name: sql`name`, newest: sql`created_at` };

const getUsers = (sort: SortItem<keyof typeof columns>[]) =>
  sql`SELECT name FROM users ${sql.orderBy(sort, columns)}`;

getUsers([{ by: "newest", direction: "desc" }, { by: "name" }]);
// SELECT name FROM users ORDER BY created_at DESC, name ASC
```

An unknown column or direction throws, so the names received are never written in the SQL. The position of the nulls depends on the database.

## Search a text

`sql.like` finds a text literally: a `%`, `_` or `\` typed by a user isn't a wildcard. Write the column before it, and `NOT` if needed.

```typescript
import { sql } from "@flowblade/sql-tag";

sql`SELECT id FROM users WHERE name ${sql.like({ contains: "da" })}`;
// SELECT id FROM users WHERE name LIKE $1               "%da%"

sql`SELECT id FROM users WHERE name NOT ${sql.like({ startsWith: "A" })}`;
// SELECT id FROM users WHERE name NOT LIKE $1           "A%"

sql`SELECT id FROM users WHERE name ${sql.like({ endsWith: "50%", ignoreCase: true })}`;
// SELECT id FROM users WHERE name ILIKE $1 ESCAPE '!'   "%50!%"
```

An empty text matches every row whose column isn't null.

`ignoreCase` depends on the [dialect](#dialects):

- DuckDB, Postgres, Databricks and Snowflake have `ILIKE`.
- MySQL, SQLite and SQL Server only have `LIKE`: the collation decides, with or without `ignoreCase`. The default one ignores the case (SQLite: of the ASCII letters only).
- Oracle: `compile()` throws. Compare in uppercase: `UPPER(name) ${sql.like({ contains: search.toUpperCase() })}`.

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

The columns are required, so an unexpected key of an object is never written. An `undefined` value throws, use `null` for a SQL `NULL`.

`sql.bulk` does the same from arrays:

```typescript
import { sql } from "@flowblade/sql-tag";

sql`INSERT INTO products (name, price) VALUES ${sql.bulk([
  ["Laptop", 999.99],
  ["Keyboard", 79.99],
])}`;
// INSERT INTO products (name, price) VALUES ($1,$2),($3,$4)
```

Every value is a parameter, and databases limit their number (65535 for Postgres). Send large inserts in several queries.

## Run the query

The Flowblade datasources for [DuckDB](https://github.com/belgattitude/flowblade/tree/main/packages/source-duckdb) and [Databricks](https://github.com/belgattitude/flowblade/tree/main/packages/source-databricks-sql) take the query directly. For another client, compile it:

```typescript
import { sql } from "@flowblade/sql-tag";

const query = sql`SELECT * FROM ${sql.identifier("users")} WHERE id = ${1}`;

query.compile({ dialect: "duckdb" }); // or "postgres"
// { sql: 'SELECT * FROM "users" WHERE id = $1', values: [1] }

query.compile({ dialect: "databricks" });
// { sql: 'SELECT * FROM `users` WHERE id = ?', values: [1] }
```

### Dialects

| Dialect               | Placeholder | Identifier    |
| --------------------- | ----------- | ------------- |
| `databricks`          | `?`         | `` `users` `` |
| `duckdb`              | `$1`        | `"users"`     |
| `mysql` (and MariaDB) | `?`         | `` `users` `` |
| `oracle`              | `:1`        | `"users"`     |
| `postgres`            | `$1`        | `"users"`     |
| `snowflake`           | `?`         | `"users"`     |
| `sqlite`              | `?`         | `"users"`     |
| `sqlserver`           | `@p1`       | `[users]`     |

A dialect changes the placeholders, the quotes and `sql.like`. The rest of the SQL is sent as you wrote it. Every dialect is tested on a real database, except Snowflake.

- **SQL Server**: name the parameters `p1`, `p2`... in the driver, ie: `request.input("p1", value)` with mssql.
- **Oracle and Snowflake**: a table created without quotes has an uppercase name. Write `sql.identifier("USERS")`, and the same for the columns of `sql.insert` and `sql.set`.
- **Oracle**: inserting several rows with `sql.insert` or `sql.bulk` requires Oracle 23ai.

### Without a dialect

A query also has the text in three styles, and `values`:

| Property          | Placeholders |
| ----------------- | ------------ |
| `query.sql`       | `?`          |
| `query.text`      | `$1`         |
| `query.statement` | `:1`         |

They don't know how to quote a name, so they throw when the query uses `sql.identifier`, `sql.insert` or `sql.set`.

### Identify a query

The compiled SQL is the same for different values, so it can group the logs or metrics of a query. Hash it if you need a short id:

```typescript
import { hash } from "node:crypto";

import { sql } from "@flowblade/sql-tag";

const query = sql`SELECT * FROM users WHERE id = ${1}`;
const compiled = query.compile({ dialect: "postgres" });

const queryId = hash("sha256", compiled.sql).slice(0, 16);
```

- `IN ($1)` and `IN ($1, $2)` are different, and so are two dialects.
- It ignores the values: don't use it alone as the key of a cached result.

## Recipes

### SQL Server: insert from JSON

A single parameter for all the rows, whatever their number.

```typescript
import { sql } from "@flowblade/sql-tag";

const products = Array.from({ length: 1000 }, (_, i) => ({
  id: i,
  name: `Product ${i}`,
}));

const query = sql<{ id: number; name: string }>`
  DECLARE @Products NVARCHAR(MAX); -- limited to 2GB
  SET @Products = ${JSON.stringify(products)};

  -- The # prefix creates a temporary table
  CREATE TABLE #products (
    id INT,
    name NVARCHAR(255)
  );

  INSERT INTO #products (id, name)
    SELECT id, name
    FROM OPENJSON(@Products) WITH (
      id INT,
      name NVARCHAR(255)
    );

  SELECT TOP ${sql.number(10)} id, name FROM #products ORDER BY id;
`;
```

## Comparison

Helpers of the libraries with a `sql` template tag, checked in December 2026 with `sql-template-tag` 5.2, [Bun SQL](https://bun.com/docs/runtime/sql) 1.5, [`typed-sql`](https://github.com/Lojhan/typed-sql) 3.0 (`@typed-sql/postgres`) and [Prisma](https://www.prisma.io/docs/orm/reference/raw-queries) 8.0 (release candidate). A dash means that no helper is documented.

Prisma 8 has few helpers in its raw tag (`db.raw.sql`): they are in its [query builder](https://www.prisma.io/docs/orm/reference/sql-query-builder), marked with 🔧 below.

| Helper | `@flowblade/sql-tag` | `sql-template-tag` | Bun SQL | `typed-sql` | Prisma 8 |
| --- | --- | --- | --- | --- | --- |
| Nested query | `${query}` | `${query}` | `${query}` | `${sql.fragment}` | `${query}` |
| `IN` with a list | `sql.in(column, ids)`, `sql.notIn` | `join(ids)` | `sql(ids)` | `sql.join(values)` | 🔧 `fns.in(column, ids)`, `fns.notIn` |
| `IN` with an empty list | No row, or every row for `notIn` | Throws | No row, but `NOT IN` matches no row either (Postgres, MySQL) | `IN ()` | - |
| Table or column name | `sql.identifier("a", "b")` | - | `sql("a.b")` | `sql.ident("a")`, one part | 🔧 Typed from the schema |
| `AND`, `OR` | `sql.and`, `sql.or` | - | - | `sql.and`, `sql.or` | 🔧 `fns.and`, `fns.or` |
| Skip the absent filters | ✅ | - | - | ✅ | - |
| Optional `WHERE` | `sql.where([...])` | - | - | `sql.where(query, filter)`, `WHERE TRUE` without filter | 🔧 `.where()` |
| Optional part | `sql.if`, `sql.fragments`, `sql.empty` | `empty` | Empty `sql` tag | `sql.empty`, `sql.append` | - |
| Literal text search | `sql.like`, wildcards escaped | - | - | - | 🔧 `fns.ilike` (Postgres), wildcards not escaped |
| Insert objects | `sql.insert(rows, columns)` | - | `sql(rows)` | - | 🔧 `.insert(rows)` |
| Insert arrays | `sql.bulk(rows)` | `bulk(rows)` | - | An array of fragments | - |
| Update from an object | `sql.set(row, columns)` | - | `sql(row)` | - | 🔧 `.update(row)` |
| `GROUP BY`, `ORDER BY` | `sql.groupBy`, `sql.orderBy` | - | - | - | 🔧 `.groupBy()`, `.orderBy()` |
| Inline number | `sql.number(10)` | - | - | - | - |
| Raw SQL | `sql.raw` | `raw` | `sql.unsafe` | `sql.raw` | - |
| JSON value | - | - | `sql.json` | `sql.json` | `param(value, { codecId })` |
| Postgres array | `${ids}`, sent as is | `${ids}`, sent as is | `sql.array(ids)` | `${ids}`, sent as is | - |

And beyond the helpers:

|  | `@flowblade/sql-tag` | `sql-template-tag` | Bun SQL | `typed-sql` | Prisma 8 |
| --- | --- | --- | --- | --- | --- |
| Databases | 8 [dialects](#dialects) | Any with `?`, `$1` or `:1` | Postgres, MySQL, MariaDB, SQLite | Postgres, MySQL, SQLite, SQL Server, DuckDB | Postgres. Early access: MySQL, MariaDB, SQLite |
| Type of the rows | Given by you, not checked | - | Given by you, not checked | Inferred from the SQL and the schema | From the schema, or declared by column |
| Runs the query | No, with a datasource or your client | No | Yes | Yes, with an adapter | Yes |
| Setup | None | None | Bun only | Schema and compiler | Schema and generated contract |

In short: `typed-sql` and Prisma check the SQL or the columns against your schema, which this library doesn't do. Bun is the simplest choice if you only run on Bun. This library fits when the same helpers must work with several databases and clients, without a build step.

## Bundle size

Bundle size is tracked by a [size-limit configuration](https://github.com/belgattitude/flowblade/blob/main/packages/sql-tag/.size-limit.ts) (minified and brotli compressed, bundled with rolldown).

| Scenario (esm)                             | Size (compressed) |
| ------------------------------------------ | ----------------: |
| `import * from '@flowblade/sql-tag'`       |         ~ 2.35 kB |
| `import { sql } from '@flowblade/sql-tag'` |         ~ 2.25 kB |

## Compatibility

| Level | CI | Description |
| --- | --- | --- |
| Node | ✅ | Requires 22.23+, ESM only. CI for 22.x, 24.x & 26.x |
| Bun | ✅ | Bun 1.4+, unit tests run on CI with the latest Bun |
| Deno | ✅ | Deno LTS, unit tests run on CI with Deno 2 |
| Browserslist | ✅ | [> 95%](https://browserslist.dev/?q=ZGVmYXVsdHMsIGNocm9tZSA%2BPSA5NiwgZmlyZWZveCA%2BPSAxMDUsIGVkZ2UgPj0gMTEzLCBzYWZhcmkgPj0gMTUsIGlvcyA%2BPSAxNSwgb3BlcmEgPj0gMTAzLCBub3QgZGVhZA%3D%3D) on 01/2025. [Chrome 96+, Firefox 90+, Edge 19+, ios 15+, Safari 15+ and Opera 77+](https://github.com/belgattitude/flowblade/blob/main/packages/sql-tag/.browserslistrc) |
| Typescript | ✅ | TS 5.0+ |
| ES syntax | ✅ | Dist files checked with [es-check](https://github.com/yowainwright/es-check) for the browsers above |

## Credits

Inspired by [Blake Embrey's sql-template-tag](https://github.com/blakeembrey/sql-template-tag), on which the first versions were built: `sql`, `join`, `bulk`, `raw` and `empty` render the same SQL.

## Contributors

Contributions are welcome. Have a look to the [CONTRIBUTING](https://github.com/belgattitude/flowblade/blob/main/CONTRIBUTING.md) document.

## Sponsors

[Sponsor](<[sponsorship](https://github.com/sponsors/belgattitude)>), [coffee](<(https://ko-fi.com/belgattitude)>), or star – All is spent for quality time with loved ones. Thanks ! 🙏❤️

### Special thanks to

<table>
  <tr>
    <td>
      <a href="https://www.jetbrains.com/?ref=belgattitude" target="_blank">
         <img width="65" src="https://asset.brandfetch.io/idarKiKkI-/id53SttZhi.jpeg" alt="Jetbrains logo" />
      </a>
    </td>
  </tr>
  <tr>
    <td align="center">
      <a href="https://www.jetbrains.com/?ref=belgattitude" target="_blank">JetBrains</a>
    </td>
   </tr>
</table>

## License

MIT © [Sébastien Vanvelthem](https://github.com/belgattitude) and contributors.

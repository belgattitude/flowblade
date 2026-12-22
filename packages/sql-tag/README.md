# @flowblade/sql-tag

Fast and lightweight ([~2.3kB](#bundle-size)) sql template tag, without dependencies.

[![npm](https://img.shields.io/npm/v/@flowblade/sql-tag?style=for-the-badge&label=Npm&labelColor=444&color=informational)](https://www.npmjs.com/package/@flowblade/sql-tag) [![changelog](https://img.shields.io/static/v1?label=&message=changelog&logo=github&style=for-the-badge&labelColor=444&color=informational)](https://github.com/belgattitude/flowblade/blob/main/packages/sql-tag/CHANGELOG.md) [![codecov](https://img.shields.io/codecov/c/github/belgattitude/flowblade?logo=codecov&label=Unit&flag=flowblade-sql-tag-unit&style=for-the-badge&labelColor=444)](https://app.codecov.io/gh/belgattitude/flowblade/tree/main/packages%2Fsql-tag) [![bundles](https://img.shields.io/static/v1?label=&message=esm@treeshake&logo=rolldown&style=for-the-badge&labelColor=444&color=informational)](https://github.com/belgattitude/flowblade/blob/main/packages/sql-tag/.size-limit.ts) [![node](https://img.shields.io/static/v1?label=Node&message=22.23%2b&logo=node.js&style=for-the-badge&labelColor=444&color=informational)](#compatibility) [![browserslist](https://img.shields.io/static/v1?label=Browser&message=%3E96%25&logo=googlechrome&style=for-the-badge&labelColor=444&color=informational)](#compatibility) [![size](https://img.shields.io/bundlephobia/minzip/@flowblade/sql-tag@latest?label=Max&style=for-the-badge&labelColor=444&color=informational)](https://bundlephobia.com/package/@flowblade/sql-tag@latest) [![downloads](https://img.shields.io/npm/dm/@flowblade/sql-tag?style=for-the-badge&labelColor=444)](https://www.npmjs.com/package/@flowblade/sql-tag) [![license](https://img.shields.io/npm/l/@flowblade/sql-tag?style=for-the-badge&labelColor=444)](https://github.com/belgattitude/flowblade/blob/main/LICENSE)

## Features

- 🛡️&nbsp; Take advantage of [template literals](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Template_literals) to prevent sql injections.
- 🤲&nbsp; Facilitate [query composition](#query-composition) and [conditional clauses](#conditionals).
- 🦄&nbsp; Separate actual sql from provided parameters.
- ⚡️&nbsp; Minimal performance overhead.
- 📐&nbsp; Lightweight (less than [~2.3kB](#bundle-size))
- ♾️️&nbsp; Tested on [node 20-24, bun, browser, workers and edge](#compatibility).
- 🌍 &nbsp; Available in ESM and CJS formats.

## Install

```bash
pnpm add @flowblade/sql-tag
```

## API

| Helpers | Description | Example |
| --- | --- | --- |
| sql.join | Join array values with optional separator | `AND id IN (${sql.join(['1', '3'])})` |
| sql.if | Conditionally add a statement | `${sql.if(isDesc, () => sql'DESC')}` |
| sql.bulk | Ease bulk inserts |  |
| sql.raw | Allow to pass unsafe values in the query. | `ORDER BY ${sql.raw('name desc')}` |
| sql.empty | Helper to represent empty string. | `${isDesc ? sql'DESC' : sql.empty}` |
| sql.identifier | Name of a table or column, quoted when compiled | `FROM ${sql.identifier('main', 'users')}` |
| sql.where | WHERE clause of optional filters, if any | `${sql.where([sql'a = 1', false])}` |
| sql.and | Combine optional filters with AND | `WHERE ${sql.and([sql'a = 1', false])}` |
| sql.or | Combine filters with OR | `AND ${sql.or([sql'a = 1', sql'b = 2'])}` |
| sql.like | Search a text, without wildcards | `WHERE name ${sql.like({ contains: 'Ada' })}` |
| sql.insert | Columns and values of an INSERT | `INSERT INTO users ${sql.insert(rows, ['name'])}` |
| sql.set | Assignments of an UPDATE | `UPDATE users SET ${sql.set(user, ['name'])}` |

## Usage

### Basic

```typescript
import { sql } from "@flowblade/sql-tag";

// 👈 User provided parameters
const params = {
  country: "BE",
  users: ["John", "Doe"],
};

const query = sql<{
  // 👈 optionally type the result
  id: number;
  username: string;
}>`
   SELECT id, username FROM users
   WHERE country = ${params.country}           -- 👈 simple param
   AND username IN (${sql.join(params.users)}) -- 👈 array param
`;

// query.sql === "SELECT id, username FROM users WHERE country = ? AND username IN (?, ?)";
// query.values === ['BE', 'John', 'Doe'];
```

### Conditionals

| For | Use |
| --- | --- |
| Optional filters | `sql.where`, `sql.and` and `sql.or` |
| Another optional part (`LIMIT`, `JOIN`...) | `sql.if` |
| A choice made by a user (ie: the sort) | A list of allowed fragments |

#### Optional filters

`sql.where` skips the filters that are `false`, `null`, `undefined` or empty, and combines the others with `AND`. Without any filter left, there is no `WHERE`.

```typescript
import { sql } from "@flowblade/sql-tag";

const getUsers = (params: { name?: string; minAge?: number }) => sql<{
  id: number;
  name: string;
}>`
  SELECT id, name FROM users
  ${sql.where([
    params.name !== undefined && sql`name = ${params.name}`,
    params.minAge !== undefined && sql`age >= ${params.minAge}`,
  ])}
`;

getUsers({ name: "Ada" }).sql; // SELECT id, name FROM users WHERE (name = ?)
getUsers({}).sql; // SELECT id, name FROM users
```

Compare explicitly (`!== undefined`, `!== ""`, `.length > 0`): an empty string or `0` isn't a skipped filter, it throws.

Use `sql.and` and `sql.or` to nest them, or after a mandatory condition:

```typescript
sql`
  SELECT id FROM users
  WHERE tenant_id = ${tenantId}
  AND ${sql.and([
    status !== undefined && sql`status = ${status}`,
    search !== undefined &&
      sql.or([sql`name = ${search}`, sql`email = ${search}`]),
  ])}
`;
```

Without any filter left, `sql.and` renders `1 = 1` and `sql.or` throws.

⚠️ A skipped filter matches more rows. Write a mandatory condition (ie: a tenant) in the query as above, not in the list, and take care with `sql.where` in an `UPDATE` or a `DELETE`: without filter, it applies to every row.

#### Share filters, not WHERE clauses

`sql.where` writes the `WHERE` keyword, `sql.and` and `sql.or` never do:

| Query | Use |
| --- | --- |
| All the filters are optional | `sql.where([...])`, without writing `WHERE` |
| There is already a `WHERE` with a mandatory condition | `AND ${sql.and([...])}` |

To reuse filters, share the list and call `sql.where` once, in the final query:

```typescript
const userFilters = (params: { name?: string; search?: string }) => [
  params.name !== undefined && sql`name = ${params.name}`,
  params.search !== undefined &&
    sql`email ${sql.like({ contains: params.search })}`,
];

sql`
  SELECT id, name FROM users
  ${sql.where([...userFilters(params), onlyActive && sql`active = ${true}`])}
`;
```

A `WHERE` written twice isn't detected when the query is built, the database rejects it with a syntax error.

#### Other optional parts

```typescript
sql`
  SELECT id, name FROM users
  ${sql.if(limit !== undefined, () => sql`LIMIT ${limit}`)}
`;
```

`sql.if` takes an optional third parameter for the other case. A ternary with `sql.empty` does the same:

```typescript
sql`
  SELECT id, name FROM users
  ${limit === undefined ? sql.empty : sql`LIMIT ${limit}`}
`;
```

A `false` or `null` written directly in a query isn't skipped, it is a value: `active = ${false}` sends `false`.

#### Choices made by a user

```typescript
const sorts = {
  name: sql`name ASC`,
  newest: sql`created_at DESC`,
};

const getUsers = (sort: keyof typeof sorts) =>
  sql`SELECT id, name FROM users ORDER BY ${sorts[sort]}`;
```

Check that the value received is one of the keys (ie: with a zod enum) before using it.

### Query composition

You can nest any query into another one.

```typescript
import { sql } from "@flowblade/sql-tag";

const getSqlUserCountByCountries = (minUsers: number) => sql`
  SELECT
    c.name as country_name,
    count(u.id) as user_count
  FROM country AS c INNER JOIN user u
  ON c.id = u.country_id
  GROUP BY c.name
  HAVING count(u.id) > ${minUsers}
`;

const compression: "zstd" | "snappy" | "gzip" = "zstd";

// Example base on DuckDb COPY statement
// but you can nest into CTE, table aliases, subqueries etc...
const query = sql`
    COPY
    (${getSqlUserCountByCountries(23)})
    TO 'usercount_by_countries.parquet'
    (FORMAT 'parquet', COMPRESSION ${compression}, ROW_GROUP_SIZE 100000);
`;

console.log(query.values); // [23, 'zstd']
console.log(query.sql); // "COPY (SELECT...."
```

### Bulk inserts

Ease bulk inserts/merge from multi rows arrays.

```typescript
import { sql } from "@flowblade/sql-tag";

const insert = sql`
   INSERT INTO product (name, price, stock, status)
   VALUES ${sql.bulk([
     ["Laptop", 999.99, 50, "active"],
     ["Keyboard", 79.99, 100, "active"],
   ])}
  `;

const { text, sql, statement, values } = insert;

insert.text; //=> "INSERT INTO product (name, price, stock, status) VALUES ($1,$2,$3,$4),($5,$6,$7,$8)"
insert.sql; //=> "INSERT INTO product (name, price, stock, status) VALUES (?,?,?,?),(?,?,?,?)"
insert.values; //=> ["Laptop", 999.99, 50, "active", "Keyboard", 79.99, 100, "active"]

// Example running the query with pglite

const result = await db.query(text, values, {});
```

### Compile for a database

`compile()` renders the query with the placeholders and the quotes of a database: `duckdb`, `postgres` or `databricks`. The Flowblade datasources do it for you.

```typescript
import { sql } from "@flowblade/sql-tag";

const query = sql`
  SELECT * FROM ${sql.identifier("main", "users")} WHERE id = ${1}
`;

query.compile({ dialect: "duckdb" });
// { sql: 'SELECT * FROM "main"."users" WHERE id = $1', values: [1] }

query.compile({ dialect: "databricks" });
// { sql: 'SELECT * FROM `main`.`users` WHERE id = ?', values: [1] }
```

An identifier has 1 to 3 parts: `sql.identifier("table")`, `sql.identifier("schema", "table")` or `sql.identifier("database", "schema", "table")`. They can be given as an array: `sql.identifier(["schema", "table"])`.

`query.sql` (`?`), `query.text` (`$1`) and `query.statement` (`:1`) don't know the database: they throw when the query contains an identifier (`sql.identifier`, `sql.insert` or `sql.set`), use `compile()`.

### Query fingerprint

`query.fingerprint` identifies the queries with the same SQL and different values, ie: to group logs or metrics. It is computed on the first access, then reused.

```typescript
const getUser = (id: number) => sql`SELECT * FROM users WHERE id = ${id}`;

getUser(1).fingerprint === getUser(2).fingerprint; // true
```

It is the same for every dialect. The number of parameters counts: `IN (?)` and `IN (?, ?)` have different fingerprints. The values don't, so don't use it alone as the key of a cached result.

### Search a text

`sql.like` matches a text literally: a `%`, `_` or `\` typed by a user isn't a wildcard.

```typescript
import { sql } from "@flowblade/sql-tag";

sql`SELECT * FROM users WHERE name ${sql.like({ contains: search })}`;
sql`SELECT * FROM users WHERE name ${sql.like({ startsWith: "Ad" })}`;
sql`SELECT * FROM users WHERE name NOT ${sql.like({ endsWith: "son" })}`;

// ILIKE
sql`SELECT * FROM users WHERE name ${sql.like({ contains: search, ignoreCase: true })}`;
```

An empty text matches every row whose column isn't null, skip the filter if needed: `search !== "" && ...` in `sql.and`. A text to escape adds an `ESCAPE '!'` clause, so the same query can have two fingerprints.

### Insert and update from objects

```typescript
import { sql } from "@flowblade/sql-tag";

const rows = [
  { name: "Ada", age: 36 },
  { name: "Alan", age: 41 },
];

sql`INSERT INTO users ${sql.insert(rows, ["name", "age"])}`;
// INSERT INTO users ("name", "age") VALUES ($1, $2), ($3, $4)

sql`UPDATE users SET ${sql.set({ name: "Ada", seen_at: sql`now()` }, ["name", "seen_at"])} WHERE id = ${1}`;
// UPDATE users SET "name" = $1, "seen_at" = now() WHERE id = $2
```

The columns are required: the other keys of the objects are never sent. An `undefined` value throws, use `null` for a SQL NULL.

## Recipes

### With transact-sql (mssql)

```typescript
import { sql } from "@flowblade/sql-tag";

const products = Array.from({ length: 1000 }, (_, i) => ({
  id: i,
  name: `Product ${i}`,
}));

const limit = 10;

const sqlRaw = sql<{ id: number; name: string }>`
  -- TRANSACT-SQL
  DECLARE @Products NVARCHAR(MAX); -- WARNING LIMIT TO 2GB
  SET @Products = ${JSON.stringify(products)};

  -- DDL (# prefix is equivalent to CREATE TEMPORATY TABLE on other db)
  CREATE TABLE #products (
    id INT,
    name NVARCHAR(255),
  );

  -- INSERT
  INSERT INTO #products (id, name)
     SELECT id, name
       FROM OPENJSON(@Products) WITH (
           id INT,
           name NVARCHAR(255)
       );

  -- SELECT
  SELECT TOP ${sql.raw(String(limit))} id, name
    FROM #products
    ORDER BY id;
`;
```

## Credits

The first versions were built on [Blake Embrey's sql-template-tag](https://github.com/blakeembrey/sql-template-tag), whose API inspired this one: `sql`, `join`, `bulk`, `raw` and `empty` render the same SQL.

Some notable differences:

- [x] Named export for sql: `import { sql } from '@flowblade/sql-tag'`.
- [x] Possibility to type the result of the query (ie `sql<Row>`).
- [x] Utility functions (join...) are directly available from the sql tag.
- [x] Add `sql.if` helper to conditionally add a statement.

## Bundle size

Bundle size is tracked by a [size-limit configuration](https://github.com/belgattitude/flowblade/blob/main/packages/sql-tag/.size-limit.ts) (minified and brotli compressed, bundled with rolldown).

| Scenario (esm)                             | Size (compressed) |
| ------------------------------------------ | ----------------: |
| `import * from '@flowblade/sql-tag'`       |         ~ 2.29 kB |
| `import { sql } from '@flowblade/sql-tag'` |         ~ 2.21 kB |

## Compatibility

| Level | CI | Description |
| --- | --- | --- |
| Node | ✅ | Requires 22.23+, CI for 22.x, 24.x & 26.x |
| Bun | ✅ | Bun 1.4+, unit tests run on CI with the latest Bun |
| Deno | ✅ | Deno LTS, unit tests run on CI with Deno 2 |
| Browserslist | ✅ | [> 95%](https://browserslist.dev/?q=ZGVmYXVsdHMsIGNocm9tZSA%2BPSA5NiwgZmlyZWZveCA%2BPSAxMDUsIGVkZ2UgPj0gMTEzLCBzYWZhcmkgPj0gMTUsIGlvcyA%2BPSAxNSwgb3BlcmEgPj0gMTAzLCBub3QgZGVhZA%3D%3D) on 01/2025. [Chrome 96+, Firefox 90+, Edge 19+, ios 15+, Safari 15+ and Opera 77+](https://github.com/belgattitude/flowblade/blob/main/packages/sql-tag/.browserslistrc) |
| Typescript | ✅ | TS 5.0 + / [are-the-type-wrong](https://github.com/arethetypeswrong/arethetypeswrong.github.io) checks on CI. |
| ES2022 | ✅ | Dist files checked with [es-check](https://github.com/yowainwright/es-check) |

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

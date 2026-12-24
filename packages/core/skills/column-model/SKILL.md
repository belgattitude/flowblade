---
name: column-model
description: >
  Use when code needs the columns of a query result of a flowblade datasource: meta.columnModel, QColumnModel, building the columns of a data grid, a table header, a form or a schema from a result, adding labels, width or alignment, picking or hiding columns, column types (decimal, bigint, datetime), or a columnModel that is undefined.
license: MIT
metadata:
  purpose: "Describe the columns of a result, to build a grid or a schema from them."
  type: core
  library: "@flowblade/core"
sources:
  - belgattitude/flowblade:docs/content/docs/core/column-model.mdx
  - belgattitude/flowblade:packages/core/src/cm/**
---

# Describe the columns of a result

A `QColumnModel` is an ordered, immutable list of columns: name, type and display hints. A datasource gives it with the rows, in `meta.columnModel`. Don't guess the types from the values of the first row.

## From a result

```typescript
import type { DatasourceInterface } from "@flowblade/core";
import { sql } from "@flowblade/sql-tag";

export const getGrid = async (ds: DatasourceInterface) => {
  const { data, meta } = await ds.queryOrThrow(
    sql`SELECT id, name, price FROM product`
  );
  if (meta.columnModel === undefined) {
    throw new Error("This datasource gives no column model");
  }

  const model = meta.columnModel.with({
    name: { display: { label: "Product name" } },
    price: { display: { label: "Price (EUR)", align: "right" } },
  });

  return {
    rows: data,
    columns: model.columns.map((column) => ({
      field: column.id,
      headerName: column.display?.label ?? column.id,
      hide: column.display?.hidden,
      width: column.display?.width,
      numeric: column.type.kind === "number" || column.type.kind === "decimal",
    })),
  };
};
```

`with()`, `pick()` and `omit()` return a new model.

## Which datasource gives it

| Datasource | `meta.columnModel` |
| --- | --- |
| DuckDB | Yes, also `ds.getColumnModel(query)` without reading the rows |
| Knex | Postgres, MySQL, and SQL Server (not for an empty result) |
| Kysely | Postgres, MySQL and SQL Server, when the pool is wrapped with `withColumnModel()` |
| Bun.sql | Postgres, without the precision, scale and length |
| Databricks SQL, SQLite | No |

A `stream()` and a transaction have none, and `result.map()` removes it: the new rows can have other columns.

## By hand

When the datasource gives none, or for a fixed schema:

```typescript
import { QColumnModel } from "@flowblade/core";

export const productModel = QColumnModel.from([
  { id: "id", type: { kind: "number", integer: true }, nullable: false },
  { id: "name", type: "string", display: { label: "Name" } },
  { id: "price", type: { kind: "decimal", precision: 10, scale: 2 } },
]);

productModel.ids(); // ["id", "name", "price"]
productModel.getColumn("price")?.type; // { kind: "decimal", precision: 10, scale: 2 }
```

`type.kind` is one of: `string`, `number`, `boolean`, `bigint`, `decimal`, `date`, `time`, `datetime`, `interval`, `uuid`, `binary`, `json`, `enum`, `array`, `object`, `map`, `union`, `unknown`.

## Common mistakes

### HIGH: a kind isn't a JavaScript type

A `decimal` or a `bigint` is a string with most drivers, but a number with some. `type.as` tells how the value is delivered (without it, a string), and `getColumnJsType(column.type)` gives the JavaScript type.

### HIGH: `nullable: undefined` read as "not null"

It means unknown, which is the usual case for a result. Only `false` means never null.

### MEDIUM: `columnModel` used without a check

It's optional. Check it, and fall back to a model written by hand.

## When you upgrade the package

The package is in `0.x`: **a minor version can have breaking changes**. Read two files in `node_modules/@flowblade/core/`, for **every** version between the old and the new one:

- `UPGRADE.md`: the breaking changes, and how to migrate. A version without any isn't in it.
- `CHANGELOG.md`: all the changes, the newest first. It's long: only read the versions you need.

Some changes compile but behave differently, ie: a new default timeout: don't rely on the type check only. This skill describes the installed version: trust it over what you remember.

Reference: [column model](https://flowblade.pages.dev/docs/core/column-model).

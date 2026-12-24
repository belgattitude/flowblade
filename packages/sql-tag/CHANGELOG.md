# @flowblade/sql-tag

## 0.9.0

### Minor Changes

- [#1702](https://github.com/belgattitude/flowblade/pull/1702) [`aa5f653`](https://github.com/belgattitude/flowblade/commit/aa5f653e0059bae257e5bec96ff8f6bcc431c53a) Thanks [@belgattitude](https://github.com/belgattitude)! - Ship skills for coding agents (Claude Code, Cursor, Codex...) in the package. They explain how to set it up, how to use it, and the mistakes to avoid.
  
  With pnpm 12.11 or newer, run `pnpm approve` to link them. With another package manager, run `npx @tanstack/intent@latest install`. See [Use with coding agents](https://flowblade.pages.dev/docs/coding-agents).

### Patch Changes

- [#1708](https://github.com/belgattitude/flowblade/pull/1708) [`ccf19b0`](https://github.com/belgattitude/flowblade/commit/ccf19b08e2c1d67023f84ad29eaaf1b4466711aa) Thanks [@belgattitude](https://github.com/belgattitude)! - Smaller packages: the JSDoc is removed from the JavaScript files
  
  It stays in the types (`.d.ts`), so your editor still shows it. The size of your bundles doesn't change.
  
  | Package | JavaScript files | Download |
  | --- | --- | --- |
  | `core` | 115.6 kB → 66.8 kB (-42%) | 95.3 kB → 82.1 kB (-14%) |
  | `source-bun-sql` | 30.7 kB → 19.8 kB (-36%) | 16.3 kB → 14.5 kB (-11%) |
  | `source-databricks-sql` | 16.5 kB → 8.5 kB (-48%) | 14.8 kB → 13.9 kB (-6%) |
  | `source-duckdb` | 99.2 kB → 58.0 kB (-42%) | 78.3 kB → 66.2 kB (-15%) |
  | `source-knex` | 38.0 kB → 24.4 kB (-36%) | 26.9 kB → 22.4 kB (-17%) |
  | `source-kysely` | 60.0 kB → 34.1 kB (-43%) | 61.0 kB → 53.7 kB (-12%) |
  | `sql-tag-format` | 3.2 kB → 1.1 kB (-64%) | 10.5 kB → 9.9 kB (-6%) |
  | `sql-tag` | 23.4 kB → 10.8 kB (-54%) | 28.1 kB → 25.0 kB (-11%) |
  | `sqlduck` | 297.3 kB → 212.5 kB (-29%) | 182.4 kB → 155.2 kB (-15%) |

## 0.8.2

### Patch Changes

- [#1698](https://github.com/belgattitude/flowblade/pull/1698) [`8414ac1`](https://github.com/belgattitude/flowblade/commit/8414ac14ea7763b90cc18f09c1d76101f9142c7c) Thanks [@belgattitude](https://github.com/belgattitude)! - Publish `UPGRADE.md` and `CHANGELOG.md` with the package, like the other packages: you, or your coding agent, can read them in `node_modules/@flowblade/sql-tag`.

## 0.8.1

### Patch Changes

- [#1652](https://github.com/belgattitude/flowblade/pull/1652) [`270cf94`](https://github.com/belgattitude/flowblade/commit/270cf94930b24424657530ae3d68f2397445bfb8) Thanks [@belgattitude](https://github.com/belgattitude)! - docs: the package homepage and the README links open the documentation website, `https://flowblade.pages.dev`

## 0.8.0

### Minor Changes

- [#1623](https://github.com/belgattitude/flowblade/pull/1623) [`8170e97`](https://github.com/belgattitude/flowblade/commit/8170e9763ca01c937e5990091b902fda6a02a9ad) Thanks [@belgattitude](https://github.com/belgattitude)! - feat(sql-tag): `sql.fragments` for the optional joins
  
  The absent parts (`false`, `null`, `undefined` or empty) are skipped, and the others are written on separate lines. Only `sql` fragments are accepted, a string throws.
  
  ```typescript
  sql`
    SELECT u.id FROM users u
    ${sql.fragments([
      withOrders && sql`LEFT JOIN orders o ON o.user_id = u.id`,
      withCountry && sql`JOIN countries c ON c.id = u.country_id`,
    ])}
  `;
  ```

## 0.7.0

### Minor Changes

- [#1613](https://github.com/belgattitude/flowblade/pull/1613) [`b6ac557`](https://github.com/belgattitude/flowblade/commit/b6ac5573843ca05f688d723130d87e55af0b6380) Thanks [@belgattitude](https://github.com/belgattitude)! - feat(sql-tag): own fragment builder without `sql-template-tag`, `compile()` and new helpers
  
  `@flowblade/sql-tag` has no dependency any more. `sql`, `join`, `bulk`, `if`, `raw`, `empty`, and the `.sql`, `.text`, `.statement` and `.values` properties give the same output as before.
  
  New:
  
  - `query.compile({ dialect })` gives `{ sql, values }` with the placeholders and the quotes of `databricks`, `duckdb`, `mysql`, `oracle`, `postgres`, `snowflake`, `sqlite` or `sqlserver`.
  - `sql.identifier("main", "users")`: a name of 1 to 3 parts (or an array of them), quoted when the query is compiled.
  - `sql.and([...])` and `sql.or([...])`: combine filters, the absent ones are skipped. `sql.where([...])` writes the WHERE clause too, or nothing without filter.
  - `sql.number(10)`: write a number where the database refuses a parameter, safer than `sql.raw`.
  - `sql.groupBy([...])` and `sql.orderBy([...])`: nothing is written without item. `sql.orderBy(items, allowed)` sorts by the columns chosen by a user, among the allowed ones.
  - `sql.in(column, values)` and `sql.notIn(column, values)`: an empty list matches no row, or every row.
  - `sql.like({ contains })`, `startsWith` or `endsWith`, with `ignoreCase`: search a text literally, its wildcards are escaped.
  - `sql.insert(rows, columns)` and `sql.set(row, columns)`: INSERT and UPDATE from objects.
  
  The datasources, the sqlduck exports and `sql-tag-format` compile the query for their database, so these helpers work everywhere.
  
  Fixed: `sql.bulk` inlines the fragments created by another copy of the library, they were bound as parameters.
  
  Breaking, see the [upgrade guide](https://github.com/belgattitude/flowblade/blob/main/packages/sql-tag/UPGRADE.md#unreleased):
  
  - Upgrade the Flowblade packages together: the fragments of an older `@flowblade/sql-tag` are bound as parameters.
  - Fragments created with `sql-template-tag` are bound as parameters too, use the helpers of `sql`.
  - `SqlTag` isn't the `Sql` class of `sql-template-tag` any more: no `instanceof Sql`, `.strings` or `.inspect()`. `{ ...query }` has no `sql`, `values` or `compile()`, and `JSON.stringify(query)` is `{}`: use the result of `compile()`.
  - `query.values` is a new array on each access, changing it doesn't change the query.
  - A function, a symbol or an array of fragments (use `sql.join`) as a value, and `sql` called as a function with a string or a plain array, throw.
  - `QueryExporter` (sqlduck) only accepts a query of the `sql` tag, not an object with `text` and `values`.
  
  The bundle of `sql-tag` grows from about 0.9 kB to 2.3 kB (compressed), and the ones of the datasources that re-export `sql` by as much.

## 0.6.0

### Minor Changes

- [#1602](https://github.com/belgattitude/flowblade/pull/1602) [`880c449`](https://github.com/belgattitude/flowblade/commit/880c4491f171a3991f5c4a6a2771eeaeaef73869) Thanks [@belgattitude](https://github.com/belgattitude)! - Raise the minimum supported Node.js version to 22.23 (`engines.node` is now `>=22.23.0`, it was `>=22.18.0`). Node 24 and 26 are unaffected. No API change.

## 0.5.2

### Patch Changes

- [#1547](https://github.com/belgattitude/flowblade/pull/1547) [`36cda40`](https://github.com/belgattitude/flowblade/commit/36cda40d8dbcc4f23e6a51ac5b4c89debd4231a9) Thanks [@belgattitude](https://github.com/belgattitude)! - `sql` and `sql.join` accept a fragment built by **another copy of the library** (ie: the `ref` of a `CrossQuery` shared between routes that the bundler built separately, or after a hot reload). Such a fragment wasn't an instance of the `Sql` class of the copy running the template, and was bound as a parameter instead of being inlined (`FROM $1`). Plain objects that only look similar are still bound.

## 0.5.1

### Patch Changes

- [#1438](https://github.com/belgattitude/flowblade/pull/1438) [`b1d4d53`](https://github.com/belgattitude/flowblade/commit/b1d4d53abb4c25fbde06c012005c4c09bc434817) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with latest dx, no code change

## 0.5.0

### Minor Changes

- [#1433](https://github.com/belgattitude/flowblade/pull/1433) [`8e2dee7`](https://github.com/belgattitude/flowblade/commit/8e2dee7b71b6bdbf8368a8099abf7c0b36bd0b24) Thanks [@belgattitude](https://github.com/belgattitude)! - Require Node.js `>=22.18.0` (was `>=20.9.0`), aligned with `@flowblade/core`. Node.js 20 is end of life.

## 0.4.2

### Patch Changes

- [#1426](https://github.com/belgattitude/flowblade/pull/1426) [`f6feeff`](https://github.com/belgattitude/flowblade/commit/f6feeff1fb3cbb4db2cce8a9b6c1b03e74466984) Thanks [@belgattitude](https://github.com/belgattitude)! - Apply the new shared lint rules (no non-null assertions, no explicit any, exhaustive switches, unused vars...).
  
  - `QResult.map` on a success result whose `data` is `undefined` now returns the error `"mapper: no rows to map"` (was a raw `TypeError` message). Empty results (`[]`) are not affected and still map to `[]`.
  - `queryOrThrow` in `source-duckdb` and `source-kysely` now relies on `QResult.getOrThrow`, error message is unchanged.
  - `sqlduck`: `rowsToColumnsChunks` iterates keys with `for...of`, measured ~7% faster on wide (26 columns) rows.

## 0.4.1

### Patch Changes

- [#1411](https://github.com/belgattitude/flowblade/pull/1411) [`489125f`](https://github.com/belgattitude/flowblade/commit/489125fd0bf82e9869082f281675d43057327a26) Thanks [@belgattitude](https://github.com/belgattitude)! - Relint code for best practices

## 0.4.0

### Minor Changes

- [#1385](https://github.com/belgattitude/flowblade/pull/1385) [`55b813c`](https://github.com/belgattitude/flowblade/commit/55b813c92b8b92aa85f66663808b355ef70fff48) Thanks [@belgattitude](https://github.com/belgattitude)! - Move to esm only

## 0.3.6

### Patch Changes

- [#1372](https://github.com/belgattitude/flowblade/pull/1372) [`512e273`](https://github.com/belgattitude/flowblade/commit/512e273a11a0608438fdc29a85bc0578f9e37656) Thanks [@belgattitude](https://github.com/belgattitude)! - Update sql-formater to 15.9.0

## 0.3.5

### Patch Changes

- [#1346](https://github.com/belgattitude/flowblade/pull/1346) [`0508230`](https://github.com/belgattitude/flowblade/commit/050823071af28214b351f393d3f270bacc9acf1c) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with latest tsdown, modernize monorepo

## 0.3.4

### Patch Changes

- [#1132](https://github.com/belgattitude/flowblade/pull/1132) [`8900220`](https://github.com/belgattitude/flowblade/commit/8900220af07074476d8bad7534eee2cb3918872d) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild using tsdown 0.22

## 0.3.3

### Patch Changes

- [#1052](https://github.com/belgattitude/flowblade/pull/1052) [`094de6f`](https://github.com/belgattitude/flowblade/commit/094de6fc7ad40821ed347e2424b7415ed75aab5b) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild using latest tsdown

## 0.3.2

### Patch Changes

- [#1018](https://github.com/belgattitude/flowblade/pull/1018) [`5889baa`](https://github.com/belgattitude/flowblade/commit/5889baa123a53dfd2a917ab4d70040726c32418b) Thanks [@belgattitude](https://github.com/belgattitude)! - Build with latest tsdown 0.21.1

## 0.3.1

### Patch Changes

- [#1007](https://github.com/belgattitude/flowblade/pull/1007) [`968c868`](https://github.com/belgattitude/flowblade/commit/968c8681bca6abfa890f3124010ae64d59ff0807) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix jsdoc

## 0.3.0

### Minor Changes

- [#1001](https://github.com/belgattitude/flowblade/pull/1001) [`1067e72`](https://github.com/belgattitude/flowblade/commit/1067e72ea26c4cc1e4268a160fbaee72fbb4b8b4) Thanks [@belgattitude](https://github.com/belgattitude)! - raw now accepts number as valid argument

## 0.2.0

### Minor Changes

- [`ffc7285`](https://github.com/belgattitude/flowblade/commit/ffc7285ba0addad8b1776d47e101fe42c1742d57) Thanks [@belgattitude](https://github.com/belgattitude)! - BC unsafeRaw is now renamed to raw

## 0.1.18

### Patch Changes

- [#964](https://github.com/belgattitude/flowblade/pull/964) [`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8) Thanks [@belgattitude](https://github.com/belgattitude)! - Replace tsup by tsdown to build packages

- [#964](https://github.com/belgattitude/flowblade/pull/964) [`9c51757`](https://github.com/belgattitude/flowblade/commit/9c51757e484cb90a375eda78808700457e4a9eb8) Thanks [@belgattitude](https://github.com/belgattitude)! - Add bun support tests (unit & e2e)

## 0.1.17

### Patch Changes

- [#922](https://github.com/belgattitude/flowblade/pull/922) [`3e2633f`](https://github.com/belgattitude/flowblade/commit/3e2633fd49b53af2b0a5c446b741d61dbc7a224b) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with esbuild 0.27.1

## 0.1.16

### Patch Changes

- [#870](https://github.com/belgattitude/flowblade/pull/870) [`3cff1d0`](https://github.com/belgattitude/flowblade/commit/3cff1d0c37fde777341a12b596c4ccafb05bae4e) Thanks [@belgattitude](https://github.com/belgattitude)! - No code change, republish from CI

## 0.1.15

### Patch Changes

- [#678](https://github.com/belgattitude/flowblade/pull/678) [`8a77da6`](https://github.com/belgattitude/flowblade/commit/8a77da6a2e12880e5655c3efdd7185822c99589a) Thanks [@belgattitude](https://github.com/belgattitude)! - Drop node 18.x, requires node 20.9.0 or higher and add node 24.x to the CI.

## 0.1.14

### Patch Changes

- [#662](https://github.com/belgattitude/flowblade/pull/662) [`a0b28d6`](https://github.com/belgattitude/flowblade/commit/a0b28d6091190cb81527f549df8e10f8a7e89b08) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix missing dependency on sql-template-tag

## 0.1.13

### Patch Changes

- [#660](https://github.com/belgattitude/flowblade/pull/660) [`a30f5e3`](https://github.com/belgattitude/flowblade/commit/a30f5e3ce23d18e9a9291b9cf3dd319dd3e40786) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix sql-template-tag external

## 0.1.12

### Patch Changes

- [#652](https://github.com/belgattitude/flowblade/pull/652) [`092d4a0`](https://github.com/belgattitude/flowblade/commit/092d4a055202723520ad49c507b2b66fac7739e3) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with tsup 8.5.0

## 0.1.11

### Patch Changes

- [#643](https://github.com/belgattitude/flowblade/pull/643) [`8733fad`](https://github.com/belgattitude/flowblade/commit/8733fada4a93582e499f5533755a033af2bc49f7) Thanks [@belgattitude](https://github.com/belgattitude)! - Rebuild with latest esbuild 0.25.4

## 0.1.10

### Patch Changes

- [#418](https://github.com/belgattitude/flowblade/pull/418) [`9b02388`](https://github.com/belgattitude/flowblade/commit/9b023886645a2f8ba86f1b90f21eaae46c54fb15) Thanks [@belgattitude](https://github.com/belgattitude)! - Internal declare external on sql-template-tag

## 0.1.9

### Patch Changes

- [#337](https://github.com/belgattitude/flowblade/pull/337) [`a4c0261`](https://github.com/belgattitude/flowblade/commit/a4c02616b082b244fc095ff97086a40f15545019) Thanks [@belgattitude](https://github.com/belgattitude)! - Update browserslist baseline

## 0.1.8

### Patch Changes

- [#328](https://github.com/belgattitude/flowblade/pull/328) [`485d95e`](https://github.com/belgattitude/flowblade/commit/485d95ee70b6af2a9ce32ee42420cd1cf8fbdd19) Thanks [@belgattitude](https://github.com/belgattitude)! - Update browserslist minimums

  ```
  defaults
  chrome >= 96
  firefox >= 94
  edge >= 91
  safari >= 15
  ios >= 15
  opera >= 83
  ```

## 0.1.7

### Patch Changes

- [#282](https://github.com/belgattitude/flowblade/pull/282) [`067a968`](https://github.com/belgattitude/flowblade/commit/067a968759302e5e5a70c45363754a77b1301f24) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix jsdoc and add bulk insert example

## 0.1.6

### Patch Changes

- [#279](https://github.com/belgattitude/flowblade/pull/279) [`2c61d77`](https://github.com/belgattitude/flowblade/commit/2c61d77025259157fe2e4e4917f52682dcd578aa) Thanks [@belgattitude](https://github.com/belgattitude)! - - Improve README with recipes for conditionals and query composition

  - Add `sql.if` helper for alternative conditional syntax.

  ```typescript
  import { sql } from "@flowblade/sql-tag";

  // 👈 User provided parameters
  const userIds = [1, 2];

  const query = sql<{
    // 👈 optionally type the result
    id: number;
    username: string;
  }>`
     SELECT id, username FROM users
     WHERE 1=1
     -- 👇 alternative 2: with ternary operator and sql.empty
     ${userIds.length > 0 ? sql`AND id IN (${sql.join(userIds)})` : sql.empty}
  
     -- 👇 alternative 2: with usage of sql.if helper
     ${sql.if(userIds.length, () => sql`AND id IN (${sql.join(userIds)})`)}
  `;

  // query.sql === "SELECT id, username FROM users WHERE 1=1 AND id IN (?, ?)";
  // query.values === [1, 2];
  ```

## 0.1.5

### Patch Changes

- [`4099ebb`](https://github.com/belgattitude/flowblade/commit/4099ebb434deaa1094c27cda0247b35e2d5ee325) - Improve documentation

## 0.1.4

### Patch Changes

- [#270](https://github.com/belgattitude/flowblade/pull/270) [`389491e`](https://github.com/belgattitude/flowblade/commit/389491e37a918d441ac574aac3ebb0700ba02d79) Thanks [@belgattitude](https://github.com/belgattitude)! - Patch version but a lot of BC for datasource components

## 0.1.3

### Patch Changes

- [#262](https://github.com/belgattitude/flowblade/pull/262) [`493e1e8`](https://github.com/belgattitude/flowblade/commit/493e1e808b8435b7dbfa8ebc2a37d95d91710925) Thanks [@belgattitude](https://github.com/belgattitude)! - Rename TaggedSql type to SqlTag

## 0.1.2

### Patch Changes

- [#250](https://github.com/belgattitude/flowblade/pull/250) [`bbacdbf`](https://github.com/belgattitude/flowblade/commit/bbacdbff458c079df721db6241c3ff042c1c0e16) Thanks [@belgattitude](https://github.com/belgattitude)! - Fix last release

## 0.1.1

### Patch Changes

- [`546c69f`](https://github.com/belgattitude/flowblade/commit/546c69f7d52aa28ca0386b8076abc4ddd531afbb) - Republish

## 0.1.0

### Minor Changes

- [#237](https://github.com/belgattitude/flowblade/pull/237) [`d39d89c`](https://github.com/belgattitude/flowblade/commit/d39d89c88586fade87037081fa14d70e087b4017) Thanks [@belgattitude](https://github.com/belgattitude)! - Initial @flowblade/sql-tag release

  ## Install

  ```bash
  yarn add @flowblade/sql-tag
  ```

  ## Usage

  ```typescript
  import { sql } from "@flowblade/sql-tag";

  // 👈 Unvalidated parameters
  const params = {
    country: "BE",
    users: ["John", "Doe"],
    ids: [1],
  };

  const query = sql<{
    id: number;
    username: string;
  }>`
     SELECT id, username FROM users
     WHERE country = ${params.country}           -- 👈 simple
     AND username IN (${sql.join(params.users)}) -- 👈 sql.join
  
     -- 👇 conditional clause with sql.empty
     ${
       params.ids.length > 0
         ? sql`AND id IN (${sql.join(params.ids)})`
         : sql.empty
     }
  `;

  // query.sql === "SELECT id, username FROM users WHERE country = ? AND username IN (?, ?) AND id IN (?)";
  // query.values === ['BE', 'John', 'Doe', 1];
  ```

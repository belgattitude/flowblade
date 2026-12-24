## Flowblade

Data store and transformation library for data-driven applications.

### Getting started

Use Node.js 22.23 or newer. Install the datasource and its database library; then follow its package README for a complete setup and query example:

```bash
pnpm add @flowblade/source-kysely kysely
# Or use DuckDB:
pnpm add @flowblade/source-duckdb @duckdb/node-api
```

See the [Kysely quick start](https://github.com/belgattitude/flowblade/tree/main/packages/source-kysely#quick-start) or [DuckDB query example](https://github.com/belgattitude/flowblade/tree/main/packages/source-duckdb#query-the-database).

### Coding agents

The packages ship skills for Claude Code, Cursor, Codex and others. See [Use with coding agents](https://flowblade.pages.dev/docs/coding-agents).

### Datasources

| Datasource | Description |
| --- | --- |
| [@flowblade/source-kysely](https://github.com/belgattitude/flowblade/tree/main/packages/source-kysely#readme) | Kysely datasource reader |
| [@flowblade/source-knex](https://github.com/belgattitude/flowblade/tree/main/packages/source-knex#readme) | Knex datasource reader |
| [@flowblade/source-duckdb](https://github.com/belgattitude/flowblade/tree/main/packages/source-duckdb#readme) | Duckdb nodejs datasource |
| [@flowblade/source-databricks-sql](https://github.com/belgattitude/flowblade/tree/main/packages/source-databricks-sql#readme) | Databricks SQL datasource |
| [@flowblade/source-bun-sql](https://github.com/belgattitude/flowblade/tree/main/packages/source-bun-sql#readme) | `Bun.sql` datasource (Postgres, SQLite in memory), experimental |

### Utilities

| Utilities | Description |
| --- | --- |
| [@flowblade/sql-tag](https://github.com/belgattitude/flowblade/tree/main/packages/sql-tag#readme) | Tagged SQL template literal |
| [@flowblade/sql-tag-format](https://github.com/belgattitude/flowblade/tree/main/packages/sql-tag-format#readme) | Tagged SQL template literal formatter utilities |

### Core (mostly internal)

| Datasource | Description |
| --- | --- |
| [@flowblade/core](https://github.com/belgattitude/flowblade/tree/main/packages/core#readme) | Shared contracts, interfaces and utils. |

### Examples

NextJs: https://flowblade-next-app.vercel.app/demo/duckdb

## Structure

```
.
├── examples
│   │── apps
│   │   │── fastify-app
│   │   └── nextjs-app
│   └── shared
│       │── db-sqlserver
│       └── duckdb-openfoodfact
└── packages
    │── source-bun-sql
    │── source-databricks-sql
    │── source-duckdb
    │── source-knex
    │── source-kysely
    │── sql-tag
    │── sql-tag-format
    └── (...)
```

## Contributors

Contributions are welcome. Take a look to the [CONTRIBUTING](https://github.com/belgattitude/flowblade/blob/main/CONTRIBUTING.md) docs or skip and try

## Support

Don't hesitate and open [an issue](https://github.com/belgattitude/flowblade/issues).

## Sponsors

[Sponsor](<[sponsorship](https://github.com/sponsors/belgattitude)>), [coffee](<(https://ko-fi.com/belgattitude)>), or star – Thanks for being awesome! 🙏❤️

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

# Flowblade site

Documentation website of Flowblade, built with [Fumadocs](https://fumadocs.dev) (Next.js).

```bash
pnpm --filter @docs/website run dev    # http://localhost:3010
pnpm --filter @docs/website run build   # static export in ./out
```

- `content/docs/core`: core, concepts, transactions and the adapters
- `content/docs/sqlduck`: SQLDuck (load, export, cross-query)
- `app/(home)`: landing page, `app/docs`: docs routes, `app/api/search`: search

The sidebar tabs come from the `root: true` folders (`meta.json`).

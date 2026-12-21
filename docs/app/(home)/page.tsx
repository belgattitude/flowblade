import Link from "next/link";
import type { ReactNode } from "react";

import { CodeCard } from "@/components/code-card";
import { LogoMark } from "@/components/logo";
import { githubUrl } from "@/lib/shared";

const queryCode = `const { data, error, meta } = await ds.query(
  db.selectFrom("user").select(["id", "name"]),
  { name: "listUsers", signal: AbortSignal.timeout(5_000) }
);

if (error) {
  // error.code: "QUERY_FAILED" | "ABORTED", nothing is thrown
  return new Response(error.message, { status: 500 });
}

// data is typed: { id: number; name: string }[]
console.log(\`\${data.length} rows in \${meta.getTotalTimeMs()}ms\`);`;

const transactionCode = `const { data: orderId, error } = await ds.transaction(
  async (tx) => {
    const { data: order } = await tx.queryOneOrThrow(createOrder);
    await tx.queryOrThrow(reserveStock(order.id));
    return order.id; // committed when the callback returns
  },
  {
    isolationLevel: "serializable",
    retry: { maxRetries: 3 }, // conflicts, with backoff
  }
);

if (error?.code === "DOMAIN_ROLLBACK") {
  console.log(error.reason, error.details);
}`;

const crossQueryCode = `const report = cross.queryBuilder
  .with({
    users: kyselySource(dsPg, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    }),
    customers: kyselySource(dsMssql, {
      query: (qb) => qb.selectFrom("customer").select(["id", "user_id"]),
      schema: z.strictObject({ id: z.int32(), user_id: z.int32() }),
    }),
  })
  .sql(({ ref }) => sql<{ name: string; customers: number }>\`
    SELECT u.name, count(c.id)::INTEGER AS customers
    FROM \${ref.users} u JOIN \${ref.customers} c ON c.user_id = u.id
    GROUP BY u.name\`);

const { data } = await cross.query(report); // Postgres + SQL Server, one query`;

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-5"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const features: { title: string; body: string; href: string; icon: ReactNode }[] = [
  {
    title: "One result shape",
    body: "Every query returns { data, error, meta }. query() never throws, queryOrThrow() throws typed errors. Same code, any database.",
    href: "/docs/core/results-and-errors",
    icon: (
      <Icon>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M3 10h18M9 10v10" />
      </Icon>
    ),
  },
  {
    title: "Typed errors",
    body: "QUERY_FAILED, ABORTED, TOO_MANY_RESULTS, TRANSACTION_CONFLICT... a closed set of codes you can branch on and map to HTTP.",
    href: "/docs/core/results-and-errors",
    icon: (
      <Icon>
        <path d="M12 3 2.5 20h19L12 3Z" />
        <path d="M12 10v4M12 17.5v.01" />
      </Icon>
    ),
  },
  {
    title: "Real transactions",
    body: "Callback transactions with isolation levels, savepoints, conflict retries with backoff, and domain rollbacks.",
    href: "/docs/core/transactions",
    icon: (
      <Icon>
        <path d="M4 7h13l-3-3M20 17H7l3 3" />
      </Icon>
    ),
  },
  {
    title: "Metadata built in",
    body: "SQL text, parameters, timings and affected rows on every result, plus a driver independent column model.",
    href: "/docs/core/metadata",
    icon: (
      <Icon>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </Icon>
    ),
  },
  {
    title: "Streaming and abort",
    body: "Iterate large results without loading them, and cancel any query with an AbortSignal.",
    href: "/docs/core/datasource-contract",
    icon: (
      <Icon>
        <path d="M3 8c3-3 6 3 9 0s6 3 9 0M3 16c3-3 6 3 9 0s6 3 9 0" />
      </Icon>
    ),
  },
  {
    title: "Bring your driver",
    body: "Adapters wrap Kysely, Knex, DuckDB and Databricks SQL. You keep the instance you already configured.",
    href: "/docs/core/adapters",
    icon: (
      <Icon>
        <path d="M9 3v5M15 3v5M6 8h12v4a6 6 0 0 1-12 0V8ZM12 18v3" />
      </Icon>
    ),
  },
];

const adapters = [
  ["Kysely", "/docs/core/adapters/kysely"],
  ["Knex", "/docs/core/adapters/knex"],
  ["DuckDB", "/docs/core/adapters/duckdb"],
  ["Databricks SQL", "/docs/core/adapters/databricks-sql"],
];

const duckTools = [
  ["Load", "Zod schema to table, appender speed", "/docs/sqlduck/load"],
  ["Export", "CSV, Parquet, Excel, in DuckDB", "/docs/sqlduck/export"],
  ["Cross-query", "join Postgres and SQL Server, with a ttl cache", "/docs/sqlduck/cross-query#caching-the-materialized-tables"],
  ["Managers", "attach, extensions, secrets", "/docs/sqlduck/managers"],
];

export default function HomePage() {
  return (
    <main className="flex-1">
      <section className="fb-hero relative overflow-hidden border-b border-fd-border">
        <div className="relative mx-auto flex max-w-4xl flex-col items-center px-6 pb-20 pt-20 text-center md:pt-28">
          <LogoMark className="mb-6 size-16 text-fd-primary" />
          <h1 className="text-4xl font-semibold tracking-tight text-fd-foreground md:text-6xl">
            Flowblade
          </h1>
          <p className="mt-4 text-xl text-fd-foreground md:text-2xl">
            One contract for every database.
          </p>
          <p className="mt-4 max-w-2xl text-fd-muted-foreground">
            Typed results, typed errors and real transactions for TypeScript,
            on Kysely, Knex, DuckDB and Databricks SQL. Plus SQLDuck, a DuckDB
            toolkit to load, export and join data across databases.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/docs/core"
              className="rounded-md bg-fd-primary px-5 py-2.5 text-sm font-medium text-fd-primary-foreground shadow-sm transition-opacity hover:opacity-90"
            >
              Get started
            </Link>
            <Link
              href="/docs/core/why"
              className="rounded-md border border-fd-border bg-fd-background px-5 py-2.5 text-sm font-medium text-fd-foreground transition-colors hover:bg-fd-accent"
            >
              Why Flowblade
            </Link>
            <a
              href={githubUrl}
              className="rounded-md border border-fd-border bg-fd-background px-5 py-2.5 text-sm font-medium text-fd-foreground transition-colors hover:bg-fd-accent"
            >
              GitHub
            </a>
          </div>
          <div className="fb-plate mt-8 flex items-center gap-3 bg-fd-background px-4 py-2.5">
            <span className="fb-tick-bl" />
            <span className="fb-tick-br" />
            <code className="font-mono text-sm text-fd-muted-foreground">
              <span className="select-none text-fd-primary">$ </span>
              pnpm add @flowblade/source-kysely kysely
            </code>
          </div>
          <ul className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-fd-muted-foreground">
            <li>TypeScript first</li>
            <li>Node.js 22.18+</li>
            <li>ESM</li>
            <li>MIT</li>
          </ul>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-6 py-16">
        <h2 className="mb-2 text-center text-2xl font-semibold tracking-tight">
          Same code, whatever the database
        </h2>
        <p className="mx-auto mb-10 max-w-xl text-center text-fd-muted-foreground">
          Handle failures as values, or throw when you prefer. Run transactions
          as a callback. The only thing that changes is the query you pass in.
        </p>
        <div className="grid gap-4 lg:grid-cols-2">
          <CodeCard title="users.ts" hint="query" code={queryCode} />
          <CodeCard title="orders.ts" hint="transaction" code={transactionCode} />
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-6 pb-16">
        <h2 className="mb-2 text-center text-2xl font-semibold tracking-tight">
          What the core gives you
        </h2>
        <p className="mx-auto mb-10 max-w-xl text-center text-fd-muted-foreground">
          The contract is defined once in <code>@flowblade/core</code>; each
          adapter only translates it to a driver.
        </p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => (
            <Link
              key={f.title}
              href={f.href}
              className="fb-plate group block p-5 transition-colors hover:bg-fd-accent/40"
            >
              <span className="fb-tick-bl" />
              <span className="fb-tick-br" />
              <span className="mb-3 inline-flex size-9 items-center justify-center rounded-md border border-fd-border bg-fd-background text-fd-primary transition-colors group-hover:border-fd-primary">
                {f.icon}
              </span>
              <h3 className="mb-1.5 font-semibold text-fd-foreground">
                {f.title}
              </h3>
              <p className="text-sm leading-relaxed text-fd-muted-foreground">
                {f.body}
              </p>
            </Link>
          ))}
        </div>
      </section>

      <section className="border-y border-fd-border bg-fd-card">
        <div className="mx-auto flex max-w-5xl flex-col items-center gap-5 px-6 py-10 text-center">
          <p className="text-sm uppercase tracking-widest text-fd-muted-foreground">
            Adapters
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            {adapters.map(([name, href]) => (
              <Link
                key={name}
                href={href}
                className="rounded-full border border-fd-border bg-fd-background px-4 py-1.5 text-sm font-medium transition-colors hover:border-fd-primary hover:text-fd-primary"
              >
                {name}
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-6 py-16">
        <div className="mb-10 text-center">
          <p className="mb-2 font-mono text-xs text-fd-primary">
            @flowblade/sqlduck
          </p>
          <h2 className="mb-2 text-2xl font-semibold tracking-tight">
            SQLDuck: move data with DuckDB
          </h2>
          <p className="mx-auto max-w-xl text-fd-muted-foreground">
            Load rows, export queries, and join data that lives in different
            databases, in one DuckDB query. Keep the loaded tables with a ttl cache so
            repeated calls don't hit the sources again.
          </p>
        </div>
        <CodeCard title="report.ts" hint="CrossQuery, Postgres + SQL Server" code={crossQueryCode} />
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {duckTools.map(([name, body, href]) => (
            <Link key={name} href={href} className="fb-plate block p-4">
              <span className="fb-tick-bl" />
              <span className="fb-tick-br" />
              <h3 className="mb-1 font-semibold text-fd-foreground">{name}</h3>
              <p className="text-sm text-fd-muted-foreground">{body}</p>
            </Link>
          ))}
        </div>
      </section>

      <footer className="border-t border-fd-border bg-fd-card">
        <div className="mx-auto grid max-w-5xl gap-8 px-6 py-10 text-sm sm:grid-cols-3">
          <div>
            <p className="mb-2 flex items-center gap-2 font-semibold">
              <LogoMark className="size-4 text-fd-primary" /> flowblade
            </p>
            <p className="text-fd-muted-foreground">
              One contract for every database. MIT licensed.
            </p>
          </div>
          <div>
            <p className="mb-2 font-semibold">Documentation</p>
            <ul className="space-y-1 text-fd-muted-foreground">
              <li><Link className="hover:text-fd-foreground" href="/docs/core">Core</Link></li>
              <li><Link className="hover:text-fd-foreground" href="/docs/core/adapters">Adapters</Link></li>
              <li><Link className="hover:text-fd-foreground" href="/docs/sqlduck">SQLDuck</Link></li>
            </ul>
          </div>
          <div>
            <p className="mb-2 font-semibold">Project</p>
            <ul className="space-y-1 text-fd-muted-foreground">
              <li><a className="hover:text-fd-foreground" href={githubUrl}>GitHub</a></li>
              <li><a className="hover:text-fd-foreground" href={`${githubUrl}/issues`}>Issues</a></li>
              <li><Link className="hover:text-fd-foreground" href="/docs/license">License</Link></li>
            </ul>
          </div>
        </div>
      </footer>
    </main>
  );
}

import Link from "next/link";
import type { ReactNode } from "react";

import { CodeCard } from "@/components/code-card";
import { CrossQueryPlayer } from "@/components/cross-query/player";
import { HeroFlow } from "@/components/hero-flow";
import { LogoMark } from "@/components/logo";
import { githubUrl } from "@/lib/shared";

const queryCode = `const { data, error, meta } = await ds.query(
  db.selectFrom("user").select(["id", "name"]),
  { name: "listUsers", timeout: 5_000 }
);

if (error) {
  // nothing is thrown, error.code tells why:
  // "QUERY_FAILED" | "QUERY_CONFLICT" | "ABORTED"
  return new Response(error.message, { status: 500 });
}

// data is typed: { id: number; name: string }[]
console.log(data.length, meta.getTotalTimeMs());`;

const transactionCode = `const { data: orderId, error } = await ds.transaction(
  async (tx) => {
    const { data: order } =
      await tx.queryOneOrThrow(createOrder);
    await tx.queryOrThrow(reserveStock(order.id));
    return order.id; // then committed
  },
  {
    isolationLevel: "serializable",
    retry: { maxAttempts: 3 }, // conflicts, with backoff
  }
);

if (error?.code === "DOMAIN_ROLLBACK") {
  console.log(error.reason, error.details);
}`;

const crossQueryCode = `const cross = new CrossQuery({ duckdb: dsDuck, concurrency: 3 });

const report = cross.queryBuilder
  .with({
    users: kyselySource(dsPg, {
      query: (qb) => qb.selectFrom("user").select(["id", "name"]),
      schema: z.strictObject({ id: z.int32(), name: z.string() }),
    }),
    customers: kyselySource(dsMssql, {
      query: (qb) => qb.selectFrom("customer").select(["id", "user_id"]),
      schema: z.strictObject({ id: z.int32(), user_id: z.int32() }),
    }),
    stats: databricksSource(dsDatabricks, {
      query: sql<{ customer_id: number; total: number }>\`
        SELECT customer_id, total FROM orders_stats\`,
      schema: z.strictObject({ customer_id: z.int32(), total: z.int32() }),
    }),
  })
  .sql(({ ref }) => sql<{ name: string; total: number }>\`
    SELECT u.name, sum(s.total)::INTEGER AS total
    FROM \${ref.users} u
    JOIN \${ref.customers} c ON c.user_id = u.id
    JOIN \${ref.stats} s ON s.customer_id = c.id
    GROUP BY u.name ORDER BY total DESC\`);

const { data } = await cross.query(report); // { name: string; total: number }[]`;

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
    body: "Every query returns { data, error, meta }. query() never throws. Prefer exceptions? Use queryOrThrow().",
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
    body: "A closed set of codes to branch on, like QUERY_FAILED or ABORTED. The original driver error stays available as the cause.",
    href: "/docs/core/results-and-errors",
    icon: (
      <Icon>
        <path d="M12 3 2.5 20h19L12 3Z" />
        <path d="M12 10v4M12 17.5v.01" />
      </Icon>
    ),
  },
  {
    title: "Transactions as a callback",
    body: "Commit and rollback are handled for you, conflict retries are one option away. Isolation levels and savepoints where supported.",
    href: "/docs/core/transactions",
    icon: (
      <Icon>
        <path d="M4 7h13l-3-3M20 17H7l3 3" />
      </Icon>
    ),
  },
  {
    title: "Metadata built in",
    body: "The SQL that ran, its parameters, timings and affected rows come with every result, without wiring a logger.",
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
    body: "Iterate over large results without loading them in memory, and pass an AbortSignal to stop waiting for a query.",
    href: "/docs/core/datasource-contract",
    icon: (
      <Icon>
        <path d="M3 8c3-3 6 3 9 0s6 3 9 0M3 16c3-3 6 3 9 0s6 3 9 0" />
      </Icon>
    ),
  },
  {
    title: "Your driver stays yours",
    body: "An adapter takes the instance you already configured. Its own API stays one getConnection() away.",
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
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-6 py-16 lg:grid-cols-[1.1fr_1fr] lg:py-24">
          <div className="flex flex-col items-center text-center lg:items-start lg:text-left">
            <h1 className="fb-rise text-4xl font-semibold leading-[1.08] tracking-tight text-fd-foreground sm:text-5xl xl:text-6xl">
              The <span className="fb-shine">thin layer</span> between your app
              and your databases.
            </h1>
            <p className="fb-rise mt-6 max-w-xl text-lg text-fd-muted-foreground [--i:1]">
              Keep Kysely, Knex, DuckDB or Databricks SQL, and write queries the
              way you already do. Flowblade wraps the connection you have and
              gives every query the same typed result, errors and metadata.
            </p>
            <div className="fb-rise mt-8 flex flex-wrap items-center justify-center gap-3 [--i:2]">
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
            <div className="fb-plate fb-rise mt-8 flex [--i:3] items-center gap-3 bg-fd-background px-4 py-2.5">
              <span className="fb-tick-bl" />
              <span className="fb-tick-br" />
              <code className="font-mono text-sm text-fd-muted-foreground">
                <span className="select-none text-fd-primary">$ </span>
                pnpm add @flowblade/source-kysely kysely
              </code>
            </div>
            <ul className="fb-rise mt-6 flex flex-wrap justify-center [--i:4] gap-x-5 gap-y-1 text-xs text-fd-muted-foreground">
              <li>TypeScript first</li>
              <li>Node.js 22.23+</li>
              <li>ESM</li>
              <li>MIT</li>
            </ul>
          </div>
          <div className="fb-rise min-w-0 [--i:3]">
            <HeroFlow />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-6 py-16">
        <h2 className="mb-2 text-center text-2xl font-semibold tracking-tight">
          Your queries, one way to run them
        </h2>
        <p className="mx-auto mb-10 max-w-xl text-center text-fd-muted-foreground">
          Pass the query you would have run anyway. You get back data or a
          typed error, and transactions are a callback.
        </p>
        <div className="grid gap-4 lg:grid-cols-2">
          <CodeCard title="users.ts" hint="query" code={queryCode} />
          <CodeCard title="orders.ts" hint="transaction" code={transactionCode} />
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-6 pb-16">
        <h2 className="mb-2 text-center text-2xl font-semibold tracking-tight">
          What the layer adds
        </h2>
        <p className="mx-auto mb-10 max-w-xl text-center text-fd-muted-foreground">
          No ORM, no query builder. Only what drivers each do differently,
          defined once in <code>@flowblade/core</code>.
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
            SQLDuck: when one database isn't enough
          </h2>
          <p className="mx-auto max-w-xl text-fd-muted-foreground">
            An optional DuckDB toolkit built on the same layer. Load rows,
            export queries, and join data from several databases in one query.
          </p>
        </div>
        <CrossQueryPlayer />
        <CodeCard title="report.ts" hint="CrossQuery, three databases" code={crossQueryCode} />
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

      <section className="border-t border-fd-border">
        <div className="mx-auto flex max-w-5xl flex-col items-center gap-5 px-6 py-16 text-center">
          <h2 className="text-2xl font-semibold tracking-tight">
            Your coding agent knows it too
          </h2>
          <p className="max-w-xl text-fd-muted-foreground">
            The packages ship skills for Claude Code, Cursor, Codex and others:
            how to use each feature, and the mistakes to avoid, for the version
            you installed.
          </p>
          <div className="fb-plate bg-fd-background px-4 py-2.5">
            <span className="fb-tick-bl" />
            <span className="fb-tick-br" />
            <code className="font-mono text-sm text-fd-muted-foreground">
              <span className="select-none text-fd-primary">$ </span>
              npx @tanstack/intent@latest install
            </code>
          </div>
          <Link
            href="/docs/coding-agents"
            className="rounded-md border border-fd-border bg-fd-background px-5 py-2.5 text-sm font-medium text-fd-foreground transition-colors hover:bg-fd-accent"
          >
            Use with coding agents
          </Link>
        </div>
      </section>

      <footer className="border-t border-fd-border bg-fd-card">
        <div className="mx-auto grid max-w-5xl gap-8 px-6 py-10 text-sm sm:grid-cols-3">
          <div>
            <p className="mb-2 flex items-center gap-2 font-semibold">
              <LogoMark className="size-4 text-fd-primary" /> flowblade
            </p>
            <p className="text-fd-muted-foreground">
              The thin layer between your app and your databases. MIT licensed.
            </p>
          </div>
          <div>
            <p className="mb-2 font-semibold">Documentation</p>
            <ul className="space-y-1 text-fd-muted-foreground">
              <li><Link className="hover:text-fd-foreground" href="/docs/core">Core</Link></li>
              <li><Link className="hover:text-fd-foreground" href="/docs/core/adapters">Adapters</Link></li>
              <li><Link className="hover:text-fd-foreground" href="/docs/sqlduck">SQLDuck</Link></li>
              <li><Link className="hover:text-fd-foreground" href="/docs/coding-agents">Coding agents</Link></li>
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

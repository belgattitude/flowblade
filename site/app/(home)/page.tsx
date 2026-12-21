import { DynamicCodeBlock } from "fumadocs-ui/components/dynamic-codeblock";
import Link from "next/link";

import { LogoMark } from "@/components/logo";
import { githubUrl } from "@/lib/shared";

const features = [
  {
    title: "One result shape",
    body: "Every query returns { data, error, meta }. query() never throws, queryOrThrow() throws typed errors. Same code, any database.",
    href: "/docs/core/results-and-errors",
  },
  {
    title: "Typed errors",
    body: "QUERY_FAILED, ABORTED, TOO_MANY_RESULTS, TRANSACTION_CONFLICT... a closed set of codes you can branch on and map to HTTP.",
    href: "/docs/core/results-and-errors",
  },
  {
    title: "Real transactions",
    body: "Callback transactions with isolation levels, savepoints, conflict retries with backoff, and domain rollbacks.",
    href: "/docs/core/transactions",
  },
  {
    title: "Metadata built in",
    body: "SQL text, parameters, timings and affected rows on every result, plus a driver independent column model.",
    href: "/docs/core/metadata",
  },
  {
    title: "Streaming and abort",
    body: "Iterate large results without loading them, and cancel any query with an AbortSignal.",
    href: "/docs/core/datasource-contract#streaming",
  },
  {
    title: "Bring your driver",
    body: "Adapters wrap Kysely, Knex, DuckDB and Databricks SQL. You keep the instance you already configured.",
    href: "/docs/core/adapters",
  },
];

const adapters = [
  ["Kysely", "/docs/core/adapters/kysely"],
  ["Knex", "/docs/core/adapters/knex"],
  ["DuckDB", "/docs/core/adapters/duckdb"],
  ["Databricks SQL", "/docs/core/adapters/databricks-sql"],
];

const sample = `const { data, error, meta } = await ds.query(
  db.selectFrom("user").select(["id", "name"]),
  { name: "listUsers", signal: AbortSignal.timeout(5_000) }
);

if (error) {
  // error.code: "QUERY_FAILED" | "ABORTED", nothing is thrown
  return new Response(error.message, { status: 500 });
}

// data is typed: { id: number; name: string }[]
console.log(\`\${data.length} rows in \${meta.getTotalTimeMs()}ms\`);`;

export default function HomePage() {
  return (
    <main className="flex-1">
      <section className="fb-hero-glow border-b border-fd-border">
        <div className="mx-auto flex max-w-4xl flex-col items-center px-6 pb-20 pt-20 text-center md:pt-28">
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
              className="rounded-md bg-fd-primary px-5 py-2.5 text-sm font-medium text-fd-primary-foreground transition-opacity hover:opacity-90"
            >
              Get started
            </Link>
            <Link
              href="/docs/core/why"
              className="rounded-md border border-fd-border px-5 py-2.5 text-sm font-medium text-fd-foreground transition-colors hover:bg-fd-accent"
            >
              Why Flowblade
            </Link>
            <a
              href={githubUrl}
              className="rounded-md border border-fd-border px-5 py-2.5 text-sm font-medium text-fd-foreground transition-colors hover:bg-fd-accent"
            >
              GitHub
            </a>
          </div>
          <div className="fb-plate mt-8 flex items-center gap-3 px-4 py-2.5">
            <span className="fb-tick-bl" />
            <span className="fb-tick-br" />
            <code className="font-mono text-sm text-fd-muted-foreground">
              <span className="select-none text-fd-primary">$ </span>
              pnpm add @flowblade/source-kysely kysely
            </code>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-6 py-16">
        <div className="fb-plate overflow-hidden">
          <span className="fb-tick-bl" />
          <span className="fb-tick-br" />
          <div className="fb-plate-bar flex items-center justify-between px-4 py-2 font-mono text-xs text-fd-muted-foreground">
            <span>users.ts</span>
            <span>same code on Kysely, Knex, DuckDB, Databricks</span>
          </div>
          <div className="[&_figure]:my-0 [&_figure]:rounded-none [&_figure]:border-0">
            <DynamicCodeBlock lang="ts" code={sample} />
          </div>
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
              className="fb-plate block p-5 transition-colors hover:bg-fd-accent/40"
            >
              <span className="fb-tick-bl" />
              <span className="fb-tick-br" />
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

      <section className="mx-auto grid max-w-5xl gap-4 px-6 py-16 md:grid-cols-2">
        <Link href="/docs/core" className="fb-plate block p-7">
          <span className="fb-tick-bl" />
          <span className="fb-tick-br" />
          <p className="mb-2 font-mono text-xs text-fd-primary">
            @flowblade/core
          </p>
          <h3 className="mb-2 text-xl font-semibold">Core and adapters</h3>
          <p className="text-sm leading-relaxed text-fd-muted-foreground">
            The datasource contract, results, errors, metadata, transactions
            and the adapters that implement them. Start here to understand
            why Flowblade behaves the way it does.
          </p>
        </Link>
        <Link href="/docs/sqlduck" className="fb-plate block p-7">
          <span className="fb-tick-bl" />
          <span className="fb-tick-br" />
          <p className="mb-2 font-mono text-xs text-fd-primary">
            @flowblade/sqlduck
          </p>
          <h3 className="mb-2 text-xl font-semibold">SQLDuck</h3>
          <p className="text-sm leading-relaxed text-fd-muted-foreground">
            Bulk-load rows into DuckDB, export queries to CSV, Parquet or
            Excel, and join data living in different databases with
            CrossQuery.
          </p>
        </Link>
      </section>

      <footer className="border-t border-fd-border py-8 text-center text-sm text-fd-muted-foreground">
        MIT licensed ·{" "}
        <a className="underline underline-offset-4" href={githubUrl}>
          belgattitude/flowblade
        </a>
      </footer>
    </main>
  );
}

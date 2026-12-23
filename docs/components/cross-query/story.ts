import type { CSSProperties } from "react";

/**
 * What the illustration tells: the `salesByUser` statement of the cross-query
 * page, with the rows it really returns. Shared by its two views, which follow
 * the same clock.
 */
export const steps = [
  {
    label: "Ask",
    seconds: 3,
    overview: {
      title: "One call, three databases",
      text: "You run one statement. Each database gets its own query, written with the tools you already use.",
    },
    technical: {
      title: "Each source has its own query",
      text: "Kysely or SQL, in the dialect of its database. The sources load one after the other by default, together here with concurrency: 3.",
    },
  },
  {
    label: "Stream",
    seconds: 4.4,
    overview: {
      title: "The rows stream into DuckDB",
      text: "Each source fills its own temporary table, in memory or in a file. Several sources can load at the same time.",
    },
    technical: {
      title: "One temporary table per source",
      text: "The Zod schema of the source creates the table. The rows are read as a stream and written in chunks.",
    },
  },
  {
    label: "Join",
    seconds: 4,
    overview: {
      title: "One SQL query joins them",
      text: "To DuckDB they are three ordinary tables. Join, group and sort them as if they lived in the same database.",
    },
    technical: {
      title: "Your DuckDB query joins the tables",
      text: "Each ref is replaced by the name of its temporary table. SQL Server links the users to their orders in Databricks.",
    },
  },
  {
    label: "Return",
    seconds: 3.6,
    overview: {
      title: "You get one typed result",
      text: "Your code receives typed rows. The temporary tables are dropped, unless you cache them for the next calls.",
    },
    technical: {
      title: "One result, then the cleanup",
      text: "query() returns data, error and meta, and never throws. The tables are dropped whatever the outcome, unless a ttl keeps them.",
    },
  },
] as const;

export type View = "overview" | "technical";

/** Second at which each step starts. */
export const starts = steps.map((_, i) =>
  steps.slice(0, i).reduce((sum, { seconds }) => sum + seconds, 0)
);
export const [, streamAt = 0, joinAt = 0, returnAt = 0] = starts;
export const duration = steps.reduce((sum, { seconds }) => sum + seconds, 0);

export type Source = {
  database: string;
  table: string;
  ref: string;
  /** Class with the colour of the source, see cross-query.css. */
  hue: string;
  sql: [string, string];
  columns: [string, string];
  /** `at`: second at which the row reaches DuckDB. `user`: the one it belongs to. */
  rows: { cells: [string, string]; at: number; user: "Ada" | "Grace" }[];
};

export const sources: [Source, Source, Source] = [
  {
    database: "Postgres",
    table: "user",
    ref: "users",
    hue: "fb-cq-postgres",
    sql: ['select "id", "name"', 'from "user"'],
    columns: ["id", "name"],
    rows: [
      { cells: ["1", "Ada"], at: 4.6, user: "Ada" },
      { cells: ["2", "Grace"], at: 5.4, user: "Grace" },
    ],
  },
  {
    database: "SQL Server",
    table: "customer",
    ref: "customers",
    hue: "fb-cq-mssql",
    sql: ['select "id", "user_id"', 'from "customer"'],
    columns: ["id", "user_id"],
    rows: [
      { cells: ["10", "1"], at: 4.8, user: "Ada" },
      { cells: ["11", "1"], at: 5.3, user: "Ada" },
      { cells: ["12", "2"], at: 5.8, user: "Grace" },
    ],
  },
  {
    database: "Databricks",
    table: "orders_stats",
    ref: "stats",
    hue: "fb-cq-databricks",
    sql: ["SELECT customer_id, total", "FROM orders_stats"],
    columns: ["customer_id", "total"],
    rows: [
      { cells: ["10", "120"], at: 5.4, user: "Ada" },
      { cells: ["11", "80"], at: 6.1, user: "Ada" },
      { cells: ["12", "300"], at: 6.8, user: "Grace" },
    ],
  },
];

/** The result, sorted by total. `at`: second at which DuckDB joins its rows. */
export const results = [
  { user: "Grace", total: "300", at: joinAt + 0.5 },
  { user: "Ada", total: "200", at: joinAt + 2 },
] as const;

export const joinedAt = (user: Source["rows"][number]["user"]): number =>
  results.find((result) => result.user === user)?.at ?? joinAt;

/** Start (and end) of the animations of an element, see cross-query.css. */
export const at = (
  seconds: number,
  vars?: Record<`--${string}`, string | number>
): CSSProperties =>
  ({ "--at": `${Math.round(seconds * 100) / 100}s`, ...vars }) as CSSProperties;

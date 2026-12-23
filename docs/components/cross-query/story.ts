import type { CSSProperties } from "react";

/**
 * What the illustration tells: the `salesByUser` statement of the cross-query
 * page, with the rows it really returns. These steps are the ones of the
 * overview and technical views, which follow the same clock.
 */
const steps = [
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

type Step = {
  label: string;
  seconds: number;
  title: string;
  text: string;
  code?: string;
};

/** Second at which each step starts. */
const startsOf = (items: readonly { seconds: number }[]) =>
  items.map((_, i) => items.slice(0, i).reduce((sum, { seconds }) => sum + seconds, 0));

const queryStarts = startsOf(steps);
export const [, streamAt = 0, joinAt = 0, returnAt = 0] = queryStarts;

const exportSteps: Step[] = [
  {
    label: "Load",
    seconds: 5.4,
    title: "Export the same statement",
    text: "Give it to a QueryExporter instead of query(). Each export runs it again: here the sources are cached, so the three files share one load.",
    code: `const exporter = new QueryExporter({
  datasource: dsDuck,
});`,
  },
  {
    label: "CSV",
    seconds: 3.6,
    title: "A CSV to download",
    text: "toResponse() returns a web Response, ready for a route handler. DuckDB writes the file: the result never goes through JavaScript objects.",
    code: `return exporter.toResponse({
  source: report,
  format: { type: "csv" },
  filename: "sales.csv",
});`,
  },
  {
    label: "Parquet",
    seconds: 3.6,
    title: "A Parquet file in the cloud",
    text: "toObjectStorage() writes straight to Azure, S3, Google Cloud Storage or R2. Nothing is written on your server.",
    code: `await exporter.toObjectStorage({
  source: report,
  format: { type: "parquet" },
  url: "s3://reports/sales.parquet",
});`,
  },
  {
    label: "Excel",
    seconds: 3.6,
    title: "An Excel file on disk",
    text: "toFile() writes to a path you choose. Any format can go to any destination: a file, an object storage or a download.",
    code: `await exporter.toFile({
  source: report,
  format: {
    type: "excel",
    header: true,
  },
  file: "/data/sales.xlsx",
});`,
  },
];

const cacheSteps: Step[] = [
  {
    label: "First call",
    seconds: 6,
    title: "The first call loads the tables",
    text: "A source with a cache option keeps its table in DuckDB after the call. Each source has its own ttl.",
    code: `kyselySource(dsPg, {
  query,
  schema,
  cache: { namespace: "pg-main", ttl: "1d" },
});`,
  },
  {
    label: "Next calls",
    seconds: 3.8,
    title: "The next calls reuse them",
    text: "No query is sent to the databases: only the join runs, in DuckDB. Calls made during a load wait for it instead of starting another.",
    code: "await cross.query(report);",
  },
  {
    label: "Expiry",
    seconds: 3.4,
    title: "One table expires",
    text: "After its ttl, a table is no longer reused. If you know that the data changed before that, invalidate the table yourself.",
    code: `cross.cache.invalidate({
  namespace: "databricks-main",
});`,
  },
  {
    label: "Refresh",
    seconds: 5.8,
    title: "Only that one is loaded again",
    text: "The next call replaces the expired table with fresh rows. The two others are still valid: Postgres and SQL Server aren't queried.",
    code: "await cross.query(report);",
  },
];

export const [, csvAt = 0, parquetAt = 0, excelAt = 0] = startsOf(exportSteps);
export const [, reuseAt = 0, expiryAt = 0, refreshAt = 0] = startsOf(cacheSteps);

export type View = "overview" | "technical" | "export" | "cache";

const story = (items: Step[], starts = startsOf(items)) => ({
  steps: items,
  starts,
  duration: items.reduce((sum, { seconds }) => sum + seconds, 0),
});

/** The views with the same `starts` tell the same story, on the same clock. */
export const stories: Record<View, ReturnType<typeof story>> = {
  overview: story(steps.map((step) => ({ ...step, ...step.overview })), queryStarts),
  technical: story(steps.map((step) => ({ ...step, ...step.technical })), queryStarts),
  export: story(exportSteps),
  cache: story(cacheSteps),
};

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

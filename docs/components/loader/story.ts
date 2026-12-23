import { startsOf, story, type Source, type Step } from "../cross-query/story";

const overviewSteps: Step[] = [
  {
    label: "Query",
    seconds: 3,
    title: "Any query becomes a stream",
    text: "Rows come from a Flowblade datasource, a generator or an array. Here, a Kysely query on Postgres.",
    code: `const rows = ds.stream(
  ds.queryBuilder
    .selectFrom("user")
    .select(["id", "name"])
);`,
  },
  {
    label: "Table",
    seconds: 3,
    title: "The schema creates the table",
    text: "Each Zod type gives a DuckDB column type. The same schema checks the rows when your code compiles.",
    code: `const schema = z.object({
  id: z.int32(),
  name: z.string(),
});`,
  },
  {
    label: "Load",
    seconds: 6.6,
    title: "The rows arrive in chunks",
    text: "Up to 2,048 rows at a time, written as columns. The next rows are only read once a chunk is written, so they don't pile up in memory.",
    code: `await loader.load({
  table: new Table({ name: "user" }),
  schema,
  rows,
});`,
  },
  {
    label: "Use it",
    seconds: 3.4,
    title: "A DuckDB table like any other",
    text: "It stays after the load. Join it, aggregate it or export it with SQL.",
    code: `await dsDuck.query(
  sql\`SELECT count(*) FROM user\`
);`,
  },
];

const modeSteps: Step[] = [
  {
    label: "Create",
    seconds: 4.4,
    title: "Only create a new table",
    text: "The default. When the table exists, the load fails before the first row, and its data stays as it was.",
    code: 'mode: "create"',
  },
  {
    label: "Replace",
    seconds: 4.4,
    title: "Start again from an empty table",
    text: "The table and its rows are replaced. Use it to refresh a copy.",
    code: 'mode: "createOrReplace"',
  },
  {
    label: "If missing",
    seconds: 4.4,
    title: "Create it once, then add",
    text: "The first load creates the table, the next ones add their rows to it.",
    code: 'mode: "createIfNotExists"',
  },
  {
    label: "Append",
    seconds: 4.4,
    title: "Add rows to an existing table",
    text: "The table is never created: when it's missing, the load fails.",
    code: 'mode: "append"',
  },
];

const typeSteps: Step[] = [
  {
    label: "Query",
    seconds: 2.6,
    title: "The query knows its types",
    text: "Kysely infers the type of each row from the columns you select.",
  },
  {
    label: "Schema",
    seconds: 3.4,
    title: "The schema checks them",
    text: "TypeScript compares the rows with the Zod schema, column by column.",
  },
  {
    label: "Table",
    seconds: 3.6,
    title: "The same schema creates the table",
    text: "Each Zod type becomes a DuckDB type. A column that isn't nullable is NOT NULL.",
  },
  {
    label: "Mismatch",
    seconds: 3.6,
    title: "A mistake doesn't compile",
    text: "If name can be null in the database, you know it before running anything. Accept it with z.string().nullable().",
  },
];

export const [, tableAt = 0, loadAt = 0, doneAt = 0] = startsOf(overviewSteps);
export const modeStarts = startsOf(modeSteps);
export const [, schemaAt = 0, ddlAt = 0, mismatchAt = 0] = startsOf(typeSteps);

export const loaderStories = {
  overview: story(overviewSteps),
  modes: story(modeSteps),
  types: story(typeSteps),
};

export const source: Source = {
  database: "Postgres",
  table: "user",
  ref: "user",
  hue: "fb-cq-postgres",
  sql: ['select "id", "name"', 'from "user"'],
  columns: ["id", "name"],
  rows: [],
};

/** 5,000 rows. `at`: second at which the chunk is written in DuckDB. */
export const chunks = [
  { ids: "1–2048", names: "Ada, Grace…", total: "2,048", at: loadAt + 1.7 },
  { ids: "2049–4096", names: "Alan, Linus…", total: "4,096", at: loadAt + 3.6 },
  { ids: "4097–5000", names: "Edsger, Ken…", total: "5,000", at: loadAt + 5.5 },
] as const;

type Outcome = { isOk: boolean; text: string };

/** What each mode does, when the table exists with two rows, and when it doesn't. */
export const outcomes: {
  mode: string;
  /** The rows already there are removed first. */
  isReplaced?: boolean;
  existing: Outcome;
  missing: Outcome;
}[] = [
  {
    mode: "create",
    existing: { isOk: false, text: "the load fails" },
    missing: { isOk: true, text: "created, 2 rows" },
  },
  {
    mode: "createOrReplace",
    isReplaced: true,
    existing: { isOk: true, text: "replaced, 2 rows" },
    missing: { isOk: true, text: "created, 2 rows" },
  },
  {
    mode: "createIfNotExists",
    existing: { isOk: true, text: "2 rows added" },
    missing: { isOk: true, text: "created, 2 rows" },
  },
  {
    mode: "append",
    existing: { isOk: true, text: "2 rows added" },
    missing: { isOk: false, text: "the load fails" },
  },
];

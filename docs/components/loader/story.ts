import { startsOf, story, type Source, type Step } from "../cross-query/story";

const overviewSteps: Step[] = [
  {
    label: "Query",
    seconds: 3.4,
    title: "Start from a query",
    text: "stream() gives its rows one after the other, instead of all at once in memory.",
    code: `const rows = ds.stream(
  ds.queryBuilder
    .selectFrom("user")
    .select(["id", "name"])
);`,
  },
  {
    label: "Create table",
    seconds: 3.4,
    title: "The table is created",
    text: "From your Zod schema: each field becomes a column, with its DuckDB type.",
    code: `const schema = z.object({
  id: z.int32(),
  name: z.string(),
});`,
  },
  {
    label: "Stream",
    seconds: 8.4,
    title: "The rows stream in, by chunks",
    text: "DuckDB receives up to 2,048 rows at once, not one INSERT per row. That's what makes it fast: a million rows in 0.4 s in our benchmark, without the time of your query.",
    code: `await loader.load({
  table: new Table({ name: "user" }),
  schema,
  rows,
});`,
  },
  {
    label: "Ready",
    seconds: 3.6,
    title: "The table is ready",
    text: "It stays in DuckDB after the load. Query it, join it or export it.",
    code: `await dsDuck.query(
  sql\`SELECT count(*) AS total FROM user\`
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

export const [, tableAt = 0, streamAt = 0, readyAt = 0] = startsOf(overviewSteps);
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

/** The rows of the first chunk, the only one filled row by row. */
export const firstRows = ["Ada", "Grace", "Alan"];
const firstChunkAt = streamAt + 2.4;
const count = 9;

/**
 * The chunks shown, faster after the first one: the last one ends a million
 * rows. `at`: second at which a chunk leaves for DuckDB.
 */
export const chunks = Array.from({ length: count }, (_, i) => ({
  id: i,
  first: i * 2048 + 1,
  at: i === 0 ? firstChunkAt : firstChunkAt + 1 + i * 0.45,
  total: (i === count - 1 ? 1_000_000 : (i + 1) * 2048).toLocaleString("en-US"),
}));

/** The lines of the table. `chunk`: the one that writes it. */
export const lines = [
  { ids: "1 – 2,048", names: "Ada, Grace, Alan…", chunk: 0 },
  { ids: "2,049 – 4,096", names: "Linus, Ken, Barbara…", chunk: 1 },
  { ids: "4,097 – 6,144", names: "Edsger, Margaret…", chunk: 2 },
  { ids: "…", names: "…", chunk: 4 },
  { ids: "999,425 – 1,000,000", names: "Donald, Radia…", chunk: count - 1 },
];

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

import { startsOf, story, type Step } from "../cross-query/story";

const queueSteps: Step[] = [
  {
    label: "Run",
    seconds: 4.8,
    title: "Two queries run at once",
    text: "Each one gets a connection of its own, up to maxConnections. A slow query doesn't block the other.",
    code: `new DuckdbConnectionManager({
  instance,
  maxConnections: 2,
});`,
  },
  {
    label: "Wait",
    seconds: 6.4,
    title: "The next ones wait, by priority",
    text: "The highest priority goes first, then the first to ask. A query already running is never stopped for another one.",
    code: `await ds.query(dashboard, {
  priority: "high",
});`,
  },
  {
    label: "Next",
    seconds: 5.8,
    title: "A connection is free: the first one goes",
    text: "When a query ends, its connection goes to the first call of the queue. A call waits 30 seconds at most, by default.",
    code: "acquireTimeoutMs: 30_000",
  },
  {
    label: "Full",
    seconds: 6,
    title: "A full queue refuses the next call",
    text: "Whatever its priority, right away, with a DuckdbQueueFullError. By default, the queue has no limit.",
    code: "maxQueueSize: 3",
  },
];

const transactionSteps: Step[] = [
  {
    label: "Begin",
    seconds: 5,
    title: "A transaction takes a connection",
    text: "It waits for its turn like a query, then all its queries run on the same connection.",
    code: `await ds.transaction(async (tx) => {
  await tx.queryOrThrow(debit);
  await tx.queryOrThrow(credit);
});`,
  },
  {
    label: "Others run",
    seconds: 5.6,
    title: "The other queries still run",
    text: "They use the other connection, one after the other. They don't see the changes of the transaction before its commit.",
  },
  {
    label: "Wait",
    seconds: 5.6,
    title: "It keeps its connection until the end",
    text: "Even between two queries, while your code does something else. With two open transactions, the next query waits.",
  },
  {
    label: "Commit",
    seconds: 5.6,
    title: "The commit gives it back",
    text: "A rollback does too. The query that waited runs. Keep your transactions short: they use a connection, even when they do nothing.",
  },
];

const crossSteps: Step[] = [
  {
    label: "Load",
    seconds: 6,
    title: "CrossQuery loads its sources first",
    text: "Each call has a connection of its own for it, on top of maxConnections: it mostly waits for your databases. Up to 16 calls load at once, by default.",
    code: `new DuckdbConnectionManager({
  instance,
  maxConnections: 2,
  maxLoadingConnections: 16,
});`,
  },
  {
    label: "Wait",
    seconds: 5.6,
    title: "Then it waits for its turn",
    text: "Its tables are ready in DuckDB. To join them, it needs one of the maxConnections, like any query. The highest priority goes first.",
  },
  {
    label: "Join",
    seconds: 5,
    title: "DuckDB joins the tables",
    text: "A connection is free: the call runs its DuckDB query, while the other one waits with its tables loaded.",
  },
  {
    label: "Return",
    seconds: 5.6,
    title: "The tables are dropped, the next one goes",
    text: "The call gives its connection back once its tables are dropped. With a cache, they stay for the next calls.",
  },
];

const exportSteps: Step[] = [
  {
    label: "Write",
    seconds: 5.4,
    title: "An export uses a connection",
    text: "It waits for its turn like a query, then DuckDB writes the file. The other queries still run.",
    code: `await exporter.toResponse({
  sql: orders,
  format: { type: "csv" },
  filename: "orders.csv",
});`,
  },
  {
    label: "Download",
    seconds: 5.4,
    title: "The download doesn't use any",
    text: "With toResponse(), the file is complete before it's sent. The connection is free for the next query, even with a slow client.",
  },
  {
    label: "Load",
    seconds: 5.4,
    title: "A CrossQuery export loads first",
    text: "Give it a CrossQuery statement as source: it loads its tables like query() does, on top of maxConnections.",
    code: `await exporter.toResponse({
  source: sales,
  format: { type: "csv" },
  filename: "sales.csv",
});`,
  },
  {
    label: "Write again",
    seconds: 5.8,
    title: "Then it writes the file",
    text: "Once its tables are ready, it waits for one of the maxConnections, and keeps it until the file is written and its tables are dropped.",
  },
];

const [, waitAt = 0, nextAt = 0, fullAt = 0] = startsOf(queueSteps);
const [, othersAt = 0, heldAt = 0, commitAt = 0] = startsOf(transactionSteps);

const [, turnAt = 0, joinAt = 0, returnAt = 0] = startsOf(crossSteps);
const [, downloadAt = 0, loadAt = 0, writeAt = 0] = startsOf(exportSteps);

export const connectionStories = {
  queue: story(queueSteps),
  transactions: story(transactionSteps),
  crossQuery: story(crossSteps),
  export: story(exportSteps),
};

/**
 * Where a call can be: just made, loading its sources, in the queue, on a
 * connection, or sent to the client.
 */
export type Place =
  | "call"
  | "loadingOne"
  | "loadingTwo"
  | "first"
  | "second"
  | "third"
  | "one"
  | "two"
  | "client";

export type Call = {
  name: string;
  /** The text on the right: its priority, or what it is. */
  tag: string;
  hue: string;
  /** Its places, and the second at which it goes to each one. */
  path: readonly [start: readonly [number, Place], ...moves: (readonly [number, Place])[]];
  /** Second at which it ends. */
  end?: number;
  /** Second at which it's refused. */
  refusedAt?: number;
  /** The progress shown, from a second to another one. */
  bars?: { from: number; to: number }[];
  /** What it runs, on its connection. A line can be replaced by the next one. */
  lines?: { text: string; line: number; at: number; to?: number }[];
};

const high = { tag: "high", hue: "fb-cq-accent" };
const normal = { tag: "normal", hue: "fb-cq-postgres" };
const low = { tag: "low", hue: "fb-cq-muted" };
const transaction = { tag: "transaction", hue: "fb-cq-mssql" };
const cross = { tag: "CrossQuery", hue: "fb-cq-databricks" };
const file = { tag: "export", hue: "fb-cq-accent" };
const query = { tag: "query", hue: "fb-cq-postgres" };

export const queueCalls: Call[] = [
  { name: "report", ...normal, path: [[0.5, "call"], [1.2, "one"]], end: nextAt + 0.7, bars: [{ from: 1.9, to: nextAt + 0.7 }] },
  { name: "export", ...low, path: [[2.1, "call"], [2.8, "two"]], end: nextAt + 3.1, bars: [{ from: 3.5, to: nextAt + 3.1 }] },
  {
    name: "archive",
    ...low,
    path: [
      [waitAt + 0.3, "call"],
      [waitAt + 0.9, "first"],
      [waitAt + 2.6, "second"],
      [waitAt + 4.4, "third"],
      [nextAt + 1.7, "second"],
      [nextAt + 4.1, "first"],
      [fullAt + 0.9, "second"],
    ],
  },
  {
    name: "stats",
    ...normal,
    path: [
      [waitAt + 2, "call"],
      [waitAt + 2.6, "first"],
      [waitAt + 4.4, "second"],
      [nextAt + 1.7, "first"],
      [nextAt + 3.5, "two"],
    ],
    bars: [{ from: nextAt + 4.2, to: fullAt + 10 }],
  },
  {
    name: "dashboard",
    ...high,
    path: [
      [waitAt + 3.8, "call"],
      [waitAt + 4.4, "first"],
      [nextAt + 1.1, "one"],
    ],
    bars: [{ from: nextAt + 1.8, to: fullAt + 9 }],
  },
  { name: "search", ...normal, path: [[fullAt + 0.3, "call"], [fullAt + 0.9, "first"]] },
  { name: "cleanup", ...low, path: [[fullAt + 2, "call"], [fullAt + 2.6, "third"]] },
  { name: "alert", ...high, path: [[fullAt + 3.7, "call"]], refusedAt: fullAt + 4.4 },
];

export const transactionCalls: Call[] = [
  {
    name: "transfer",
    ...transaction,
    path: [[0.5, "call"], [1.2, "one"]],
    end: commitAt + 1.6,
    lines: [
      { text: "✓ BEGIN", line: 0, at: 2.2 },
      { text: "✓ UPDATE account", line: 1, at: 3.2 },
      { text: "… your code", line: 2, at: heldAt + 3.4, to: commitAt + 0.3 },
      { text: "✓ COMMIT", line: 2, at: commitAt + 0.7 },
    ],
  },
  {
    name: "dashboard",
    ...query,
    path: [[othersAt + 0.3, "call"], [othersAt + 0.9, "two"]],
    end: othersAt + 2.3,
    bars: [{ from: othersAt + 1.6, to: othersAt + 2.3 }],
  },
  {
    name: "stats",
    ...query,
    path: [[othersAt + 2.4, "call"], [othersAt + 3, "two"]],
    end: heldAt + 0.2,
    bars: [{ from: othersAt + 3.7, to: heldAt + 0.2 }],
  },
  {
    name: "import",
    ...transaction,
    path: [[heldAt + 0.3, "call"], [heldAt + 0.9, "two"]],
    lines: [
      { text: "✓ BEGIN", line: 0, at: heldAt + 1.7 },
      { text: "✓ INSERT INTO event", line: 1, at: heldAt + 2.2 },
    ],
  },
  {
    name: "search",
    ...query,
    path: [
      [heldAt + 2.4, "call"],
      [heldAt + 3, "first"],
      [commitAt + 2.2, "one"],
    ],
    bars: [{ from: commitAt + 2.9, to: commitAt + 12 }],
  },
];

export const crossCalls: Call[] = [
  {
    name: "report",
    ...query,
    path: [[0.4, "call"], [1, "one"]],
    end: joinAt + 0.4,
    bars: [{ from: 1.7, to: joinAt + 0.4 }],
  },
  {
    name: "sales",
    ...cross,
    path: [
      [1.8, "call"],
      [2.4, "loadingOne"],
      [turnAt + 1.8, "first"],
      [joinAt + 0.8, "one"],
    ],
    end: returnAt + 1.7,
    bars: [
      { from: 3.1, to: turnAt + 1.5 },
      { from: joinAt + 1.5, to: returnAt + 0.4 },
    ],
    lines: [
      { text: "SELECT … JOIN", line: 0, at: joinAt + 1.6 },
      { text: "✓ tables dropped", line: 1, at: returnAt + 0.7 },
    ],
  },
  {
    name: "stock",
    ...cross,
    path: [
      [3.4, "call"],
      [4, "loadingTwo"],
      [turnAt + 3.5, "second"],
      [joinAt + 1.4, "first"],
      [returnAt + 2.1, "one"],
    ],
    bars: [
      { from: 4.7, to: turnAt + 3.2 },
      { from: returnAt + 2.8, to: returnAt + 9 },
    ],
    lines: [{ text: "SELECT … JOIN", line: 0, at: returnAt + 2.9 }],
  },
  {
    name: "stats",
    ...query,
    path: [[turnAt + 0.2, "call"], [turnAt + 0.8, "two"]],
    bars: [{ from: turnAt + 1.5, to: returnAt + 8 }],
  },
];

export const exportCalls: Call[] = [
  {
    name: "orders.csv",
    ...file,
    path: [[0.5, "call"], [1.1, "one"], [downloadAt + 0.9, "client"]],
    end: loadAt + 1.6,
    bars: [
      { from: 1.8, to: downloadAt + 0.5 },
      { from: downloadAt + 1.6, to: loadAt + 1.5 },
    ],
    lines: [{ text: "COPY … TO file", line: 0, at: 1.9, to: downloadAt + 0.5 }],
  },
  {
    name: "report",
    ...query,
    path: [[2.6, "call"], [3.2, "two"]],
    end: loadAt + 2.2,
    bars: [{ from: 3.9, to: loadAt + 2.2 }],
  },
  {
    name: "search",
    ...query,
    path: [[downloadAt + 1.8, "call"], [downloadAt + 2.4, "one"]],
    end: writeAt + 2,
    bars: [{ from: downloadAt + 3.1, to: writeAt + 2 }],
  },
  {
    name: "sales.csv",
    ...file,
    path: [
      [loadAt + 0.3, "call"],
      [loadAt + 0.9, "loadingOne"],
      [writeAt + 0.9, "first"],
      [writeAt + 2.4, "one"],
    ],
    bars: [
      { from: loadAt + 1.6, to: writeAt + 0.6 },
      { from: writeAt + 3.1, to: writeAt + 9 },
    ],
    lines: [{ text: "COPY … TO file", line: 0, at: writeAt + 3.2 }],
  },
  {
    name: "stats",
    ...query,
    path: [[loadAt + 2.8, "call"], [loadAt + 3.4, "two"]],
    bars: [{ from: loadAt + 4.1, to: writeAt + 9 }],
  },
];

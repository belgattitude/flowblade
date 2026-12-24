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

const [, waitAt = 0, nextAt = 0, fullAt = 0] = startsOf(queueSteps);
const [, othersAt = 0, heldAt = 0, commitAt = 0] = startsOf(transactionSteps);

export const connectionStories = {
  queue: story(queueSteps),
  transactions: story(transactionSteps),
};

/** Where a call can be: just made, in the queue, or on a connection. */
export type Place = "call" | "first" | "second" | "third" | "one" | "two";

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
  /** What a transaction runs. A line can be replaced by the next one. */
  lines?: { text: string; line: number; at: number; to?: number }[];
};

const high = { tag: "high", hue: "fb-cq-accent" };
const normal = { tag: "normal", hue: "fb-cq-postgres" };
const low = { tag: "low", hue: "fb-cq-muted" };
const transaction = { tag: "transaction", hue: "fb-cq-mssql" };
const query = { tag: "query", hue: "fb-cq-postgres" };

export const queueCalls: Call[] = [
  { name: "report", ...normal, path: [[0.5, "call"], [1.2, "one"]], end: nextAt + 0.7 },
  { name: "export", ...low, path: [[2.1, "call"], [2.8, "two"]], end: nextAt + 3.1 },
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
  },
  {
    name: "dashboard",
    ...high,
    path: [
      [waitAt + 3.8, "call"],
      [waitAt + 4.4, "first"],
      [nextAt + 1.1, "one"],
    ],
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
  },
  {
    name: "stats",
    ...query,
    path: [[othersAt + 2.4, "call"], [othersAt + 3, "two"]],
    end: heldAt + 0.2,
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
  },
];

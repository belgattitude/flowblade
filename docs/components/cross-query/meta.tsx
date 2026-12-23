import type { ReactNode } from "react";

import { at, cleanupAt, readAt, sources, sqlAt } from "./story";

/** Seconds of the animation for a millisecond of the call. */
const pace = 0.085;
const loadAt = 0.6;
/** Milliseconds from the first source to the cleanup. */
const elapsed = 49;

type Span = {
  name: string;
  detail: string;
  hue: string;
  /** In milliseconds, as in the meta. */
  start: number;
  timeMs: number;
  /** Seconds at which it starts, and how long it takes to draw. */
  at: number;
  length: number;
};

const [users, customers, stats] = sources;

const load = (
  { ref, hue }: (typeof sources)[number],
  origin: string,
  rows: number,
  timeMs: number
): Span => ({
  name: ref,
  detail: `${origin}, ${rows} rows`,
  hue,
  start: 0,
  timeMs,
  at: loadAt,
  length: Math.max(timeMs * pace, 0.2),
});

const spans: Span[] = [
  load(users, "cache-hit", 2, 0),
  load(customers, "loaded", 3, 22),
  load(stats, "loaded", 3, 44),
  {
    name: "sql",
    detail: "salesByUser, 2 rows",
    hue: "fb-cq-accent",
    start: 46,
    timeMs: 2,
    at: sqlAt + 0.5,
    length: 0.8,
  },
  {
    name: "cleanup",
    detail: "2 tables dropped",
    hue: "fb-cq-muted",
    start: 48,
    timeMs: 1,
    at: cleanupAt + 0.5,
    length: 0.6,
  },
];
const spanEnd = (index: number) => (spans[index]?.at ?? 0) + (spans[index]?.length ?? 0);

/** The main lines of the logs, the names of the tables are shortened. */
const logs: { at: number; level: string; from: string; hue: string; text: string }[] = [
  {
    at: 0.3,
    level: "debug",
    from: "sqlduck",
    hue: "fb-cq-muted",
    text: "Materializing 3 source(s): users, customers, stats",
  },
  {
    at: spanEnd(0),
    level: "debug",
    from: "sqlduck",
    hue: users.hue,
    text: "Source 'users': cache-hit, table '_cache_users_…'",
  },
  {
    at: spanEnd(1),
    level: "debug",
    from: "sqlduck",
    hue: customers.hue,
    text: "Materialized source 'customers' into table '_mat_customers_…' (3 rows) in 22ms",
  },
  {
    at: spanEnd(2),
    level: "debug",
    from: "sqlduck",
    hue: stats.hue,
    text: "Materialized source 'stats' into table '_mat_stats_…' (3 rows) in 44ms",
  },
  {
    at: spanEnd(2) + 0.3,
    level: "debug",
    from: "sqlduck",
    hue: "fb-cq-muted",
    text: "Materialized 3 source(s) in 46ms (1 cache-hit, 2 loaded)",
  },
  {
    at: spanEnd(3),
    level: "info",
    from: "duckdb",
    hue: "fb-cq-accent",
    text: 'Query "salesByUser" executed in 2ms, affected 2 row(s)',
  },
  {
    at: spanEnd(4),
    level: "debug",
    from: "sqlduck",
    hue: "fb-cq-muted",
    text: "Cleaned up in 1ms: 2 table(s) dropped, 1 shared table(s) released",
  },
];

const total = spans.reduce((sum, { timeMs }) => sum + timeMs, 0);

const read: [string, string][] = [
  ["meta.name", '"salesByUser"'],
  ["meta.getSpans().length", String(spans.length)],
  ["meta.getTotalTimeMs()", String(total)],
  ['meta.getSpansByType("sql")[0].sql', '"SELECT u.name, …"'],
];

const Panel = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="fb-cq-panel fb-cq-accent" aria-label={title}>
    <p className="fb-cq-panel-title">{title}</p>
    {children}
  </section>
);

/** The spans and the logs of a call, as they are written. */
export function Meta() {
  return (
    <div className="fb-cq-meta">
      <Panel title="meta.getSpans()">
        <ol className="fb-code fb-cq-spans">
          {spans.map((span) => (
            <li key={span.name} className={`fb-cq-span ${span.hue}`}>
              <span className="fb-cq-in" style={at(span.at)}>
                <span className="fb-cq-strong">{span.name}</span>
                <small>{span.detail}</small>
              </span>
              <span className="fb-cq-time fb-cq-in" style={at(span.at + span.length)}>
                {span.timeMs}ms
              </span>
              <span className="fb-cq-track">
                <span
                  style={at(span.at, {
                    "--length": `${span.length}s`,
                    "--left": `${(span.start / elapsed) * 100}%`,
                    "--width": `${(span.timeMs / elapsed) * 100}%`,
                  })}
                />
              </span>
            </li>
          ))}
        </ol>
      </Panel>
      <Panel title="Your app">
        <div className="fb-code fb-cq-sql">
          <p>const &#123; data, meta &#125; =</p>
          <p className="mb-3 pl-4">
            await cross.query(report, &#123; name: <span className="s">&quot;salesByUser&quot;</span> &#125;);
          </p>
          {read.map(([call, value], i) => (
            <p key={call} className="fb-cq-in" style={at(readAt + 0.4 + i * 0.5)}>
              {call}
              <span className="c block pl-4">{value}</span>
            </p>
          ))}
        </div>
      </Panel>
      <Panel title="Logs">
        <ol className="fb-code mt-2">
          {logs.map((log) => (
            <li key={log.text} className={`fb-cq-log fb-cq-in ${log.hue}`} style={at(log.at)}>
              <span className="fb-cq-dot" />
              <span>{log.level}</span>
              <span>{log.from}</span>
              <span>{log.text}</span>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}

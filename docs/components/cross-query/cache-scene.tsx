import {
  backToFront,
  Canvas,
  Database,
  exit,
  origin,
  places,
  Platform,
  ResultTable,
  SourceTable,
  SourceWire,
} from "./scene";
import { at, expiryAt, results, reuseAt, sources, tagsAt } from "./story";

const card = { x: 134, y: 412, w: 292, h: 150 };
/** The first row of the story reaches DuckDB at this second. */
const firstRowAt = sources[0].rows[0]?.at ?? 0;
/** From the start of a load to its first row. */
const loadSeconds = 1.6;

/** `loads`: seconds at which the table is loaded, `drops`: at which it is dropped. */
const tables: {
  ttl: string;
  tag: string;
  loads: number[];
  drops: number[];
  reads: number[];
  expiresAt?: number;
}[] = [
  {
    ttl: "1d",
    tag: "people",
    loads: [0.4, tagsAt + 2.9],
    drops: [tagsAt + 1.1],
    reads: [reuseAt + 0.8, expiryAt + 5.6],
  },
  {
    ttl: "1h",
    tag: "people",
    loads: [0.4, tagsAt + 2.9],
    drops: [tagsAt + 1.1],
    reads: [reuseAt + 0.8, expiryAt + 5.6],
  },
  {
    ttl: "5m",
    tag: "orders",
    loads: [0.4, expiryAt + 2.2],
    drops: [expiryAt + 2.1],
    reads: [reuseAt + 0.8, tagsAt + 5.6],
    expiresAt: expiryAt + 0.4,
  },
];

/** `start`: DuckDB receives the call. `end`: it has the result. */
const calls: { name: string; text: string; start: number; end: number; leave?: number }[] = [
  { name: "1st call", text: "3 loaded", start: 0.1, end: 4.5, leave: reuseAt },
  { name: "2nd call", text: "3 reused", start: reuseAt + 0.3, end: reuseAt + 1.9, leave: expiryAt },
  {
    name: "3rd call",
    text: "1 loaded, 2 reused",
    start: expiryAt + 1.7,
    end: expiryAt + 6.2,
    leave: tagsAt,
  },
  { name: "4th call", text: "2 loaded, 1 reused", start: tagsAt + 2.4, end: tagsAt + 6.2 },
];
const invalidateAt = tagsAt + 0.3;

/** What your app does, in order. */
const lines = [
  ...calls.map(({ name, text, end }) => ({ name, text, at: end + 0.8 })),
  { name: "invalidate", text: "tag people", at: invalidateAt },
].toSorted((a, b) => a.at - b.at);

/** The tables stay in DuckDB from a call to the next one, until they expire or are invalidated. */
export function CacheScene() {
  return (
    <Canvas
      top={-16}
      height={590}
      label="The first call loads three tables, kept in DuckDB. The second one reuses them without a query to the databases. The Databricks table expires: the third call loads only this one again. Then the tag people is invalidated: the tables of Postgres and SQL Server are dropped, and loaded again by the fourth call."
    >
      <path className="fb-cq-wire" d={`M${exit[0]} ${card.y}V${exit[1]}`} />
      {[...calls.map(({ start }) => start), invalidateAt].map((start) => (
        <path
          key={start}
          className="fb-cq-pulse fb-cq-accent"
          d={`M${exit[0]} ${card.y}V${origin[1]}`}
          pathLength={100}
          style={at(start)}
        />
      ))}
      <Platform />
      {backToFront.map((i) => (
        <SourceWire key={i} index={i} calls={tables[i]?.loads ?? []} />
      ))}
      {backToFront.map((i) => (
        <Database
          key={i}
          x={places[i].x}
          source={sources[i]}
          loads={(tables[i]?.loads ?? []).map((start) => ({
            from: start + 0.5,
            to: start + loadSeconds + (sources[i].rows.at(-1)?.at ?? 0) - firstRowAt,
          }))}
          lines={[`ttl: ${tables[i]?.ttl}`, `tag: ${tables[i]?.tag}`]}
        />
      ))}

      {backToFront.map((i) => (
        <g key={i} className={sources[i].hue}>
          {tables[i]?.loads.map((start, load) => {
            const { drops, reads, expiresAt } = tables[i] ?? { drops: [], reads: [] };
            const dropAt = drops[load];
            const isFresh = i === 2 && load === 1;
            const table = (
              <SourceTable
                index={i}
                headerAt={start + 0.4}
                shift={start + loadSeconds - firstRowAt}
                // an order was added meanwhile
                rows={
                  isFresh
                    ? sources[i].rows.map((row) =>
                        row.user === "Grace" ? { ...row, cells: [row.cells[0], "340"] } : row
                      )
                    : sources[i].rows
                }
                matches={() =>
                  reads.filter((read) => read > start && read < (dropAt ?? Infinity))
                }
              />
            );
            return dropAt === undefined ? (
              <g key={start}>{table}</g>
            ) : (
              <g key={start} className="fb-cq-drop" style={at(dropAt)}>
                {expiresAt === undefined ? (
                  table
                ) : (
                  <g className="fb-cq-expire" style={at(expiresAt)}>
                    {table}
                  </g>
                )}
              </g>
            );
          })}
        </g>
      ))}

      <g className="fb-cq-accent">
        {calls.map(({ name, end, leave }, call) => {
          const table = (
            <ResultTable
              headerAt={end - 0.2}
              rows={results.map((row, i) => ({
                ...row,
                total: call >= 2 && row.user === "Grace" ? "340" : row.total,
                at: end + i * 0.2,
              }))}
            />
          );
          return leave === undefined ? (
            <g key={name}>{table}</g>
          ) : (
            <g key={name} className="fb-cq-out" style={at(leave)}>
              {table}
            </g>
          );
        })}
        {calls.map(({ name, end }) => (
          <path
            key={name}
            className="fb-cq-pulse"
            d={`M${exit[0]} ${exit[1]}V${card.y}`}
            pathLength={100}
            style={at(end + 0.4)}
          />
        ))}
        <rect className="fb-cq-card" x={card.x} y={card.y} width={card.w} height={card.h} rx="6" />
        <text className="fb-cq-table" x={card.x + 16} y={card.y + 24}>
          your app
        </text>
        {lines.map(({ name, text, at: shownAt }, i) => (
          <g key={name} className="fb-cq-in" style={at(shownAt)}>
            <text className="fb-cq-code" x={card.x + 16} y={card.y + 48 + i * 21}>
              {name}
            </text>
            <text className="fb-cq-code fb-cq-strong" x={card.x + 112} y={card.y + 48 + i * 21}>
              {text}
            </text>
          </g>
        ))}
      </g>
    </Canvas>
  );
}

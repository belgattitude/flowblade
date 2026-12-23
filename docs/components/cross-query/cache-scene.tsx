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
import {
  at,
  expiryAt,
  refreshAt,
  results,
  reuseAt,
  sources,
  type Source,
} from "./story";

const firstShift = -2.6;
const refreshShift = refreshAt - 3.1;
const card = { x: 134, y: 412, w: 292, h: 106 };
const ttls = ["1d", "1h", "5m"] as const;
/** The source whose table expires. */
const expired = 2;

const lastRow = (index: 0 | 1 | 2, shift: number) =>
  (sources[index].rows.at(-1)?.at ?? 0) + shift;

/** An order was added meanwhile. */
const freshRows: Source["rows"] = sources[expired].rows.map((row) =>
  row.user === "Grace" ? { ...row, cells: [row.cells[0], "340"] } : row
);

/** `start`: DuckDB receives the call. `end`: it has the result. */
const calls = [
  { name: "1st call", text: "3 loaded", start: 0.2, end: 4.5, leave: reuseAt },
  { name: "2nd call", text: "3 reused", start: reuseAt + 0.3, end: reuseAt + 1.9, leave: expiryAt },
  { name: "3rd call", text: "1 loaded, 2 reused", start: refreshAt + 0.2, end: refreshAt + 4.2 },
];

/** The tables stay in DuckDB from a call to the next one, until they expire. */
export function CacheScene() {
  return (
    <Canvas
      height={528}
      label="The first call loads three tables, kept in DuckDB. The second one reuses them without a query to the databases. The Databricks table expires: the third call loads only this one again."
    >
      <path className="fb-cq-wire" d={`M${exit[0]} ${card.y}V${exit[1]}`} />
      {calls.map(({ name, start }) => (
        <path
          key={name}
          className="fb-cq-pulse fb-cq-accent"
          d={`M${exit[0]} ${card.y}V${origin[1]}`}
          pathLength={100}
          style={at(start)}
        />
      ))}
      <Platform />
      {backToFront.map((i) => (
        <SourceWire key={i} index={i} calls={i === expired ? [0.6, refreshAt + 0.7] : [0.6]} />
      ))}
      {backToFront.map((i) => (
        <Database
          key={i}
          x={places[i].x}
          source={sources[i]}
          loads={[
            { from: 1.1, to: lastRow(i, firstShift) },
            ...(i === expired
              ? [{ from: refreshAt + 1.2, to: lastRow(i, refreshShift) }]
              : []),
          ]}
        >
          ttl: {ttls[i]}
        </Database>
      ))}

      {backToFront.map((i) => {
        const table = (
          <SourceTable
            index={i}
            headerAt={0.7 + i * 0.12}
            shift={firstShift}
            matches={() =>
              i === expired ? [reuseAt + 0.8] : [reuseAt + 0.8, refreshAt + 3.4]
            }
          />
        );
        return i === expired ? (
          <g key={i} className={sources[i].hue}>
            <g className="fb-cq-drop" style={at(refreshAt + 0.5)}>
              <g className="fb-cq-expire" style={at(expiryAt + 0.6)}>
                {table}
              </g>
            </g>
            <SourceTable
              index={i}
              headerAt={refreshAt + 1.3}
              shift={refreshShift}
              rows={freshRows}
              matches={() => []}
            />
          </g>
        ) : (
          <g key={i} className={sources[i].hue}>
            {table}
          </g>
        );
      })}

      <g className="fb-cq-accent">
        {calls.map(({ name, end, leave }, call) => {
          const table = (
            <ResultTable
              headerAt={end - 0.2}
              rows={results.map((row, i) => ({
                ...row,
                total: call === 2 && row.user === "Grace" ? "340" : row.total,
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
        {calls.map(({ name, text, end }, i) => (
          <g key={name} className="fb-cq-in" style={at(end + 0.8)}>
            <text className="fb-cq-code" x={card.x + 16} y={card.y + 48 + i * 21}>
              {name}
            </text>
            <text className="fb-cq-code fb-cq-strong" x={card.x + 104} y={card.y + 48 + i * 21}>
              {text}
            </text>
          </g>
        ))}
      </g>
    </Canvas>
  );
}

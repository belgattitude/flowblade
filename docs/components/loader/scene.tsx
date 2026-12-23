import {
  Box,
  Canvas,
  Database,
  databaseBottom,
  exit,
  flightSeconds,
  gap,
  lineDepth,
  lineHeight,
  onTop,
  Platform,
  platform,
  project,
  wire,
} from "../cross-query/scene";
import { at } from "../cross-query/story";
import { chunks, doneAt, source, tableAt } from "./story";

const size = platform - gap * 2;
const idWidth = 84;
const columns = [
  { name: "id", type: "INTEGER", x: gap, w: idWidth },
  { name: "name", type: "VARCHAR", x: gap + idWidth + 3, w: size - idWidth - 3 },
] as const;
const chunkDepth = 38;
const chunkY = (index: number) => gap + 34 + index * 51;
const from = [280, databaseBottom + 18] as const;
const card = { x: 158, y: 412, w: 244, h: 70 };

/** A line or a chunk of the table: one box per column. */
function Columns({
  y,
  depth,
  height,
  texts,
}: {
  y: number;
  depth: number;
  height: number;
  texts: readonly [string, string];
}) {
  return columns.map(({ name, x, w }, i) => (
    <g key={name}>
      <Box x={x} y={y} w={w} d={depth} h={height} />
      <text
        className="fb-cq-cell"
        transform={onTop(project(x + 7, y + depth / 2, height))}
        dominantBaseline="central"
      >
        {texts[i]}
      </text>
    </g>
  ));
}

/** Postgres, the chunks and the DuckDB table. */
export function LoaderScene() {
  return (
    <Canvas
      height={490}
      label="The rows of a Postgres query are loaded in a DuckDB table created from a Zod schema, in three chunks: 2,048 rows, 2,048 rows, then the last 904. The table stays after the load."
    >
      <path className="fb-cq-wire" d={`M${exit[0]} ${card.y}V${exit[1]}`} />
      <Platform areas={[{ x: gap, y: gap, w: size, d: size }]} />

      <g className={source.hue}>
        <path className="fb-cq-wire" d={wire(from, project(platform / 2, gap))} />
        <path
          className="fb-cq-pulse"
          d={wire(project(platform / 2, gap), from)}
          pathLength={100}
          style={at(0.5)}
        />
      </g>
      {/* reads the rows of one chunk, then waits until it's written */}
      <Database
        x={from[0]}
        source={source}
        loads={[
          { from: 1.2, to: 2.3 },
          ...chunks.map((chunk) => ({ from: chunk.at - 1.7, to: chunk.at - 0.6 })),
        ]}
      />

      <g className="fb-cq-accent">
        <g className="fb-cq-in fb-cq-header" style={at(tableAt + 0.6)}>
          <Columns y={gap} depth={lineDepth + 6} height={lineHeight} texts={["id", "name"]} />
        </g>
        {columns.map(({ name, type, x, w }, i) => (
          <g key={name} className="fb-cq-in" style={at(tableAt + 1.2 + i * 0.4)}>
            <text
              className="fb-cq-table"
              transform={onTop(project(x + w - 6, gap + (lineDepth + 6) / 2, lineHeight))}
              textAnchor="end"
              dominantBaseline="central"
              style={{ fontSize: 10 }}
            >
              {type}
            </text>
          </g>
        ))}
      </g>

      <g className={source.hue}>
        {chunks.map((chunk, i) => {
          const y = chunkY(i);
          const [toX, toY] = project(platform / 2, y + chunkDepth / 2, 10);
          const start = chunk.at - flightSeconds;
          return (
            <g key={chunk.ids} className="fb-cq-fly-x" style={at(start, { "--dx": `${from[0] - toX}px` })}>
              <g className="fb-cq-fly-y" style={at(start, { "--dy": `${from[1] - toY}px` })}>
                <g className="fb-cq-match" style={at(doneAt + 0.5 + i * 0.2)}>
                  <Columns y={y} depth={chunkDepth} height={10} texts={[chunk.ids, chunk.names]} />
                </g>
              </g>
            </g>
          );
        })}
      </g>

      <g className="fb-cq-accent">
        <path
          className="fb-cq-pulse"
          d={`M${exit[0]} ${exit[1]}V${card.y}`}
          pathLength={100}
          style={at(doneAt + 1.3)}
        />
        <rect className="fb-cq-card" x={card.x} y={card.y} width={card.w} height={card.h} rx="6" />
        <rect
          className="fb-cq-card-on"
          x={card.x}
          y={card.y}
          width={card.w}
          height={card.h}
          rx="6"
          style={at(doneAt + 1.8)}
        />
        <g className="fb-cq-out" style={at(doneAt + 1.6)}>
          <text className="fb-cq-table" x={card.x + 16} y={card.y + 25}>
            rows loaded
          </text>
          {["0", ...chunks.map(({ total }) => total)].map((total, i) => {
            const shownAt = chunks[i - 1]?.at;
            const hiddenAt = chunks[i]?.at;
            const text = (
              <text className="fb-cq-code fb-cq-strong" x={card.x + 16} y={card.y + 50}>
                {total}
              </text>
            );
            const until =
              hiddenAt === undefined ? text : (
                <g className="fb-cq-out" style={at(hiddenAt - 0.1)}>
                  {text}
                </g>
              );
            return (
              <g key={total} className="fb-cq-in" style={at(shownAt === undefined ? 0 : shownAt + 0.15)}>
                {until}
              </g>
            );
          })}
        </g>
        <g className="fb-cq-in" style={at(doneAt + 1.9)}>
          <text className="fb-cq-table" x={card.x + 16} y={card.y + 25}>
            count(*)
          </text>
          <text className="fb-cq-code fb-cq-strong" x={card.x + 16} y={card.y + 50}>
            5000
          </text>
        </g>
      </g>
    </Canvas>
  );
}

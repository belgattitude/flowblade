import { useId } from "react";

import {
  at,
  joinAt,
  joinedAt,
  results,
  returnAt,
  sources,
  streamAt,
  type Source,
} from "./story";

/* Isometric drawing: x goes down to the right, y down to the left, z up. */

type Point = readonly [number, number];

const round = (value: number) => Math.round(value * 10) / 10;
const origin: Point = [280, 152];
const project = (x: number, y: number, z = 0): Point => [
  round(origin[0] + (x - y) * 0.866),
  round(origin[1] + (x + y) * 0.5 - z),
];
const points = (...corners: Point[]) =>
  corners.map((corner) => corner.join(",")).join(" ");

/** Transform of a text written on a top, or on the front left face. */
const onTop = ([x, y]: Point) => `matrix(.866 .5 -.866 .5 ${x} ${y})`;
const onFront = ([x, y]: Point) => `matrix(.866 .5 0 1 ${x} ${y})`;

type BoxProps = {
  x: number;
  y: number;
  z?: number;
  w: number;
  d: number;
  h: number;
};

function Box({ x, y, z = 0, w, d, h }: BoxProps) {
  const top = z + h;
  return (
    <>
      <polygon
        className="fb-cq-front"
        points={points(
          project(x, y + d, top),
          project(x + w, y + d, top),
          project(x + w, y + d, z),
          project(x, y + d, z)
        )}
      />
      <polygon
        className="fb-cq-side"
        points={points(
          project(x + w, y, top),
          project(x + w, y + d, top),
          project(x + w, y + d, z),
          project(x + w, y, z)
        )}
      />
      <polygon
        className="fb-cq-top"
        points={points(
          project(x, y, top),
          project(x + w, y, top),
          project(x + w, y + d, top),
          project(x, y + d, top)
        )}
      />
    </>
  );
}

/* The DuckDB platform holds four tables: one per source, the result in front. */
const platform = 210;
const gap = 12;
const cell = (platform - gap * 3) / 2;
const far = gap * 2 + cell;
const slots = {
  postgres: { x: gap, y: far },
  mssql: { x: gap, y: gap },
  databricks: { x: far, y: gap },
  result: { x: far, y: far },
};
const lineDepth = 18;
const lineHeight = 5;
/** The header is the line 0. */
const lineY = (line: number) => line * (cell / 4);

function Line({
  slot,
  line,
  text,
}: {
  slot: Point;
  line: number;
  text: [string, string];
}) {
  const [x, y] = slot;
  const top = y + lineY(line);
  return (
    <>
      <Box x={x} y={top} w={cell} d={lineDepth} h={lineHeight} />
      {text.map((value, i) => (
        <text
          key={i}
          className="fb-cq-cell"
          transform={onTop(
            project(i === 0 ? x + 7 : x + cell - 7, top + lineDepth / 2, lineHeight)
          )}
          textAnchor={i === 0 ? "start" : "end"}
          dominantBaseline="central"
        >
          {value}
        </text>
      ))}
    </>
  );
}

const discs = [2, 1, 0];
const databaseTop = 62;
const databaseBottom = databaseTop + 46;
const radius = { x: 36, y: 20.8 };

function Database({ x, source }: { x: number; source: Source }) {
  return (
    <g className={source.hue}>
      <text className="fb-cq-name" x={x} y={18} textAnchor="middle">
        {source.database}
      </text>
      <text className="fb-cq-table" x={x} y={34} textAnchor="middle">
        {source.table}
      </text>
      {discs.map((disc) => {
        const y = databaseTop + disc * 17;
        return (
          <g key={disc}>
            <path
              className="fb-cq-front"
              d={`M${x - radius.x} ${y}v12a${radius.x} ${radius.y} 0 0 0 ${radius.x * 2} 0v-12z`}
            />
            <ellipse className="fb-cq-top" cx={x} cy={y} rx={radius.x} ry={radius.y} />
            <ellipse
              className="fb-cq-busy"
              cx={x}
              cy={y}
              rx={radius.x}
              ry={radius.y}
              style={at(1.5 + (2 - disc) * 0.2, {
                "--count": Math.round(
                  ((source.rows.at(-1)?.at ?? streamAt) - 1.7) / 0.9
                ),
              })}
            />
          </g>
        );
      })}
    </g>
  );
}

/** From a database to its table. Its rows follow the same curve, see `.fb-cq-fly-x`. */
const wire = ([fromX, fromY]: Point, [toX, toY]: Point) => {
  const middle = (fromY + toY) / 2;
  return `M${fromX} ${fromY}C${fromX} ${middle} ${toX} ${middle} ${toX} ${toY}`;
};

const flightSeconds = 0.9;
const card = { x: 158, y: 412, w: 244, h: 70 };

const places = [
  { x: 110, slot: slots.postgres },
  { x: 280, slot: slots.mssql },
  { x: 450, slot: slots.databricks },
] as const;

const lineCenter = (slot: { x: number; y: number }, line: number) =>
  project(slot.x + cell / 2, slot.y + lineY(line) + lineDepth / 2, lineHeight);

/** The three databases, DuckDB and your app. */
export function Scene() {
  const id = useId();
  const exit = project(platform, platform, -22);
  return (
    <svg
      viewBox="40 0 480 490"
      role="img"
      aria-label="The rows of Postgres, SQL Server and Databricks stream into three temporary DuckDB tables. DuckDB joins them, returns the result to your app, then the temporary tables are dropped."
      className="fb-cq-scene mx-auto block h-auto w-full max-w-[540px]"
    >
      <defs>
        <pattern id={`${id}grid`} width="34.64" height="20" patternUnits="userSpaceOnUse">
          <path className="fb-cq-ground" d="M0 0 34.64 20M0 20 34.64 0" />
        </pattern>
        <radialGradient id={`${id}fade`}>
          <stop offset="0.45" stopColor="#fff" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <mask id={`${id}mask`}>
          <ellipse cx="280" cy="270" rx="250" ry="170" fill={`url(#${id}fade)`} />
        </mask>
      </defs>
      <rect x="40" y="90" width="480" height="370" fill={`url(#${id}grid)`} mask={`url(#${id}mask)`} />

      {/* the call goes up behind DuckDB, then to each database */}
      <path className="fb-cq-wire" d={`M${exit[0]} ${card.y}V${exit[1]}`} />
      <path
        className="fb-cq-pulse fb-cq-accent"
        d={`M${exit[0]} ${card.y}V${origin[1]}`}
        pathLength={100}
        style={at(0.3)}
      />

      <Platform />

      {sources.map((source, i) => {
        const { x, slot } = places[i] ?? places[0];
        const from: Point = [x, databaseBottom + 18];
        const to = project(slot.x + cell / 2, slot.y + cell / 2);
        return (
          <g key={source.table} className={source.hue}>
            <path className="fb-cq-wire" d={wire(from, to)} />
            <path
              className="fb-cq-pulse"
              d={wire(to, from)}
              pathLength={100}
              style={at(0.9)}
            />
          </g>
        );
      })}

      {sources.map((source, i) => (
        <Database key={source.table} x={places[i]?.x ?? 0} source={source} />
      ))}

      {/* back to front: a table hides the ones behind it */}
      {([1, 0, 2] as const).map((i) => {
        const source = sources[i];
        const { slot, x } = places[i];
        return (
          <g key={source.table} className={`${source.hue} fb-cq-drop`} style={at(returnAt + 0.9 + i * 0.25)}>
            <g className="fb-cq-in" style={at(streamAt + 0.1 + i * 0.12)}>
              <g className="fb-cq-header">
                <Line slot={[slot.x, slot.y]} line={0} text={[source.ref, ""]} />
              </g>
            </g>
            {source.rows.map((row, rowIndex) => {
              const [toX, toY] = lineCenter(slot, rowIndex + 1);
              return (
                <g
                  key={row.cells.join()}
                  className="fb-cq-fly-x"
                  style={at(row.at - flightSeconds, { "--dx": `${x - toX}px` })}
                >
                  <g
                    className="fb-cq-fly-y"
                    style={at(row.at - flightSeconds, {
                      "--dy": `${databaseBottom + 18 - toY}px`,
                    })}
                  >
                    <g className="fb-cq-match" style={at(joinedAt(row.user))}>
                      <Line slot={[slot.x, slot.y]} line={rowIndex + 1} text={row.cells} />
                    </g>
                  </g>
                </g>
              );
            })}
          </g>
        );
      })}

      {/* the joined rows slide to the result */}
      {sources.map((source, i) => {
        const { slot } = places[i] ?? places[0];
        return (
          <g key={source.table} className={source.hue}>
            {source.rows.map((row, rowIndex) => {
              const line = results.findIndex(({ user }) => user === row.user) + 1;
              const from = lineCenter(slot, rowIndex + 1);
              const to = lineCenter(slots.result, line);
              return (
                <g
                  key={row.cells.join()}
                  className="fb-cq-slide"
                  style={at(joinedAt(row.user) + 0.3, {
                    "--dx": `${round(to[0] - from[0])}px`,
                    "--dy": `${round(to[1] - from[1])}px`,
                  })}
                >
                  <Box
                    x={slot.x}
                    y={slot.y + lineY(rowIndex + 1)}
                    w={cell}
                    d={lineDepth}
                    h={lineHeight}
                  />
                </g>
              );
            })}
          </g>
        );
      })}
      <g className="fb-cq-accent fb-cq-leave" style={at(returnAt + 0.2)}>
        <g className="fb-cq-in" style={at(joinAt + 0.2)}>
          <g className="fb-cq-header">
            <Line slot={[slots.result.x, slots.result.y]} line={0} text={["result", ""]} />
          </g>
        </g>
        {results.map(({ user, total, at: joined }, i) => (
          <g key={user} className="fb-cq-in" style={at(joined + 0.95)}>
            <Line slot={[slots.result.x, slots.result.y]} line={i + 1} text={[user, total]} />
          </g>
        ))}
      </g>

      <g className="fb-cq-accent">
        <path
          className="fb-cq-pulse"
          d={`M${exit[0]} ${exit[1]}V${card.y}`}
          pathLength={100}
          style={at(returnAt + 0.4)}
        />
        <rect className="fb-cq-card" x={card.x} y={card.y} width={card.w} height={card.h} rx="6" />
        <rect
          className="fb-cq-card-on"
          x={card.x}
          y={card.y}
          width={card.w}
          height={card.h}
          rx="6"
          style={at(returnAt + 0.8)}
        />
        <text className="fb-cq-table" x={card.x + 16} y={card.y + 25}>
          your app
        </text>
        <g className="fb-cq-out" style={at(returnAt + 0.7)}>
          <text className="fb-cq-code" x={card.x + 16} y={card.y + 50}>
            await cross.query(report)
          </text>
        </g>
        <g className="fb-cq-in" style={at(returnAt + 0.9)}>
          {results.map(({ user, total }, i) => (
            <text key={user} className="fb-cq-code" x={card.x + 16} y={card.y + 50}>
              <tspan x={card.x + 16 + i * 112}>{user}</tspan>
              <tspan className="fb-cq-strong" dx="8">
                {total}
              </tspan>
            </text>
          ))}
        </g>
      </g>
    </svg>
  );
}

function Platform() {
  return (
    <g className="fb-cq-platform">
      <Box x={0} y={0} z={-22} w={platform} d={platform} h={22} />
      {Object.entries(slots).map(([name, { x, y }]) => (
        <polygon
          key={name}
          className="fb-cq-slot"
          points={points(
            project(x, y),
            project(x + cell, y),
            project(x + cell, y + cell),
            project(x, y + cell)
          )}
        />
      ))}
      <text className="fb-cq-platform-name" transform={onFront(project(12, platform, -16))}>
        DuckDB
      </text>
    </g>
  );
}

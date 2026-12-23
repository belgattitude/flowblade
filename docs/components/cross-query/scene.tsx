import { useId, type ReactNode } from "react";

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

export type Point = readonly [number, number];

export const round = (value: number) => Math.round(value * 10) / 10;
export const origin: Point = [280, 152];
export const project = (x: number, y: number, z = 0): Point => [
  round(origin[0] + (x - y) * 0.866),
  round(origin[1] + (x + y) * 0.5 - z),
];
const points = (...corners: Point[]) =>
  corners.map((corner) => corner.join(",")).join(" ");

/** Transform of a text written on a top, or on the front left face. */
export const onTop = ([x, y]: Point) => `matrix(.866 .5 -.866 .5 ${x} ${y})`;
const onFront = ([x, y]: Point) => `matrix(.866 .5 0 1 ${x} ${y})`;

type BoxProps = {
  x: number;
  y: number;
  z?: number;
  w: number;
  d: number;
  h: number;
};

export function Box({ x, y, z = 0, w, d, h }: BoxProps) {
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
export const platform = 210;
export const gap = 12;
export const cell = (platform - gap * 3) / 2;
const far = gap * 2 + cell;
const slots = {
  postgres: { x: gap, y: far },
  mssql: { x: gap, y: gap },
  databricks: { x: far, y: gap },
  result: { x: far, y: far },
};
export const lineDepth = 18;
export const lineHeight = 5;
/** The header is the line 0. */
const lineY = (line: number) => line * (cell / 4);

export function Line({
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
export const databaseBottom = databaseTop + 46;
const radius = { x: 36, y: 20.8 };

/** `loads`: seconds between which its query runs. */
export function Database({
  x,
  source,
  loads,
  lines = [source.table],
}: {
  x: number;
  source: Source;
  loads: { from: number; to: number }[];
  /** Written under the name of the database, the last one just above it. */
  lines?: string[];
}) {
  return (
    <g className={source.hue}>
      <text className="fb-cq-name" x={x} y={34 - lines.length * 16} textAnchor="middle">
        {source.database}
      </text>
      {lines.map((line, i) => (
        <text
          key={line}
          className="fb-cq-table"
          x={x}
          y={34 - (lines.length - 1 - i) * 16}
          textAnchor="middle"
        >
          {line}
        </text>
      ))}
      {discs.map((disc) => {
        const y = databaseTop + disc * 17;
        return (
          <g key={disc}>
            <path
              className="fb-cq-front"
              d={`M${x - radius.x} ${y}v12a${radius.x} ${radius.y} 0 0 0 ${radius.x * 2} 0v-12z`}
            />
            <ellipse className="fb-cq-top" cx={x} cy={y} rx={radius.x} ry={radius.y} />
            {loads.map(({ from, to }) => (
              <ellipse
                key={from}
                className="fb-cq-busy"
                cx={x}
                cy={y}
                rx={radius.x}
                ry={radius.y}
                style={at(from + (2 - disc) * 0.2, {
                  "--count": Math.round((to - from - 0.2) / 0.9),
                })}
              />
            ))}
          </g>
        );
      })}
    </g>
  );
}

/** From a database to its table. Its rows follow the same curve, see `.fb-cq-fly-x`. */
export const wire = ([fromX, fromY]: Point, [toX, toY]: Point) => {
  const middle = (fromY + toY) / 2;
  return `M${fromX} ${fromY}C${fromX} ${middle} ${toX} ${middle} ${toX} ${toY}`;
};

export const flightSeconds = 0.9;
const card = { x: 158, y: 412, w: 244, h: 70 };

export const places = [
  { x: 110, slot: slots.postgres },
  { x: 280, slot: slots.mssql },
  { x: 450, slot: slots.databricks },
] as const;

/** Where the result leaves DuckDB, towards the app. */
export const exit = project(platform, platform, -22);

const lineCenter = (slot: { x: number; y: number }, line: number) =>
  project(slot.x + cell / 2, slot.y + lineY(line) + lineDepth / 2, lineHeight);

/** The drawing area, with the ground under DuckDB. */
export function Canvas({
  top = 0,
  height,
  label,
  children,
}: {
  top?: number;
  height: number;
  label: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <svg
      viewBox={`40 ${top} 480 ${height}`}
      role="img"
      aria-label={label}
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
      {children}
    </svg>
  );
}

/** From DuckDB to a database. `calls`: seconds at which DuckDB asks for its rows. */
export function SourceWire({ index, calls }: { index: 0 | 1 | 2; calls: number[] }) {
  const { x, slot } = places[index];
  const from: Point = [x, databaseBottom + 18];
  const to = project(slot.x + cell / 2, slot.y + cell / 2);
  return (
    <g className={sources[index].hue}>
      <path className="fb-cq-wire" d={wire(from, to)} />
      {calls.map((seconds) => (
        <path
          key={seconds}
          className="fb-cq-pulse"
          d={wire(to, from)}
          pathLength={100}
          style={at(seconds)}
        />
      ))}
    </g>
  );
}

/** Back to front: a table hides the ones behind it. */
export const backToFront = [1, 0, 2] as const;

/**
 * The table of a source, filled by the rows of its database.
 * `shift`: seconds between the rows of the story and these ones.
 * `matches`: seconds at which DuckDB reads a row.
 */
export function SourceTable({
  index,
  headerAt,
  shift = 0,
  rows = sources[index].rows,
  matches,
}: {
  index: 0 | 1 | 2;
  headerAt: number;
  shift?: number;
  rows?: Source["rows"];
  matches: (row: Source["rows"][number]) => number[];
}) {
  const { slot, x } = places[index];
  return (
    <>
      <g className="fb-cq-in" style={at(headerAt)}>
        <g className="fb-cq-header">
          <Line slot={[slot.x, slot.y]} line={0} text={[sources[index].ref, ""]} />
        </g>
      </g>
      {rows.map((row, rowIndex) => {
        const [toX, toY] = lineCenter(slot, rowIndex + 1);
        const start = row.at + shift - flightSeconds;
        return (
          <g
            key={row.cells.join()}
            className="fb-cq-fly-x"
            style={at(start, { "--dx": `${x - toX}px` })}
          >
            <g
              className="fb-cq-fly-y"
              style={at(start, { "--dy": `${databaseBottom + 18 - toY}px` })}
            >
              {matches(row).reduce<ReactNode>(
                (line, seconds) => (
                  <g className="fb-cq-match" style={at(seconds)}>
                    {line}
                  </g>
                ),
                <Line slot={[slot.x, slot.y]} line={rowIndex + 1} text={row.cells} />
              )}
            </g>
          </g>
        );
      })}
    </>
  );
}

/** The result of the join, in front. `at`: second at which each line appears. */
export function ResultTable({
  headerAt,
  rows,
}: {
  headerAt: number;
  rows: readonly { user: string; total: string; at: number }[];
}) {
  const slot: Point = [slots.result.x, slots.result.y];
  return (
    <>
      <g className="fb-cq-in" style={at(headerAt)}>
        <g className="fb-cq-header">
          <Line slot={slot} line={0} text={["result", ""]} />
        </g>
      </g>
      {rows.map((row, i) => (
        <g key={row.user} className="fb-cq-in" style={at(row.at)}>
          <Line slot={slot} line={i + 1} text={[row.user, row.total]} />
        </g>
      ))}
    </>
  );
}

/** The three databases, DuckDB and your app. */
export function Scene() {
  return (
    <Canvas
      height={490}
      label="The rows of Postgres, SQL Server and Databricks stream into three temporary DuckDB tables. DuckDB joins them, returns the result to your app, then the temporary tables are dropped."
    >
      {/* the call goes up behind DuckDB, then to each database */}
      <path className="fb-cq-wire" d={`M${exit[0]} ${card.y}V${exit[1]}`} />
      <path
        className="fb-cq-pulse fb-cq-accent"
        d={`M${exit[0]} ${card.y}V${origin[1]}`}
        pathLength={100}
        style={at(0.3)}
      />

      <Platform />

      {backToFront.map((i) => (
        <SourceWire key={i} index={i} calls={[0.9]} />
      ))}

      {backToFront.map((i) => (
        <Database
          key={i}
          x={places[i].x}
          source={sources[i]}
          loads={[{ from: 1.5, to: sources[i].rows.at(-1)?.at ?? streamAt }]}
        />
      ))}

      {backToFront.map((i) => (
        <g key={i} className={`${sources[i].hue} fb-cq-drop`} style={at(returnAt + 0.9 + i * 0.25)}>
          <SourceTable
            index={i}
            headerAt={streamAt + 0.1 + i * 0.12}
            matches={(row) => [joinedAt(row.user)]}
          />
        </g>
      ))}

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
        <ResultTable
          headerAt={joinAt + 0.2}
          rows={results.map((row) => ({ ...row, at: row.at + 0.95 }))}
        />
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
    </Canvas>
  );
}

type Area = { x: number; y: number; w: number; d: number };

const quarters: Area[] = Object.values(slots).map((slot) => ({ ...slot, w: cell, d: cell }));

/** DuckDB. `areas`: where its tables go. */
export function Platform({ areas = quarters }: { areas?: Area[] }) {
  return (
    <g className="fb-cq-platform">
      <Box x={0} y={0} z={-22} w={platform} d={platform} h={22} />
      {areas.map(({ x, y, w, d }) => (
        <polygon
          key={`${x}-${y}`}
          className="fb-cq-slot"
          points={points(
            project(x, y),
            project(x + w, y),
            project(x + w, y + d),
            project(x, y + d)
          )}
        />
      ))}
      <text className="fb-cq-platform-name" transform={onFront(project(12, platform, -16))}>
        DuckDB
      </text>
    </g>
  );
}

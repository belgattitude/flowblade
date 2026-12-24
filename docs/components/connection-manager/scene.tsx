import type { ReactNode } from "react";

import { at } from "../cross-query/story";
import {
  crossCalls,
  exportCalls,
  queueCalls,
  transactionCalls,
  type Call,
  type Place,
} from "./story";

/* On the left the calls and their queue, on the right the connections. */
const card = { w: 196, h: 38 };
const column = { left: 12, right: 276, w: 220 };
const inLeft = column.left + 12;
const inRight = column.right + 12;
const connectionHeight = 140;

type Layout = {
  height: number;
  /** Where the sources are loaded, when it's shown. */
  loading?: number;
  queue: { y: number; h: number };
  connections: readonly [one: number, two: number];
  duckdb: number;
  places: Partial<Record<Place, readonly [x: number, y: number]>>;
};

const simple: Layout = {
  height: 416,
  queue: { y: 118, h: 194 },
  connections: [16, 172],
  duckdb: 350,
  places: {
    call: [inLeft, 46],
    first: [inLeft, 156],
    second: [inLeft, 206],
    third: [inLeft, 256],
    one: [inRight, 50],
    two: [inRight, 206],
  },
};

/** The loading calls between the new ones and the queue. */
const withLoading: Layout = {
  height: 502,
  loading: 112,
  queue: { y: 270, h: 140 },
  connections: [112, 270],
  duckdb: 440,
  places: {
    call: [inLeft, 46],
    loadingOne: [inLeft, 148],
    loadingTwo: [inLeft, 198],
    first: [inLeft, 306],
    second: [inLeft, 356],
    one: [inRight, 146],
    two: [inRight, 304],
    client: [inRight, 46],
  },
};

const placeOf = ({ places }: Layout, place: Place) => places[place] ?? [0, 0];

function Lines({ lines }: { lines: NonNullable<Call["lines"]> }) {
  return lines.map(({ text, line, at: start, to }) => {
    const shown = (
      <text className="fb-cq-table fb-cq-in" x="4" y={card.h + 20 + line * 18} style={at(start)}>
        {text}
      </text>
    );
    return to === undefined ? (
      <g key={text}>{shown}</g>
    ) : (
      <g key={text} className="fb-cq-out" style={at(to)}>
        {shown}
      </g>
    );
  });
}

/** A call, going from place to place. */
function CallCard({ call, layout }: { call: Call; layout: Layout }) {
  const { name, tag, hue, path, end, refusedAt, lines, bars = [] } = call;
  const [[start, from], ...moves] = path;
  const [x, y] = placeOf(layout, from);
  let content: ReactNode = (
    <g className="fb-cq-in" style={at(start)}>
      <g transform={`translate(${x} ${y})`}>
        <rect className="fb-cq-card" width={card.w} height={card.h} rx="6" />
        <rect className="fb-cq-outcome" width={card.w} height={card.h} rx="6" />
        <text className="fb-cq-cell fb-cq-strong" x="12" y="24">
          {name}
        </text>
        <text className="fb-cq-table" x={card.w - 12} y="24" textAnchor="end">
          {tag}
        </text>
        {bars.map((bar) => (
          <g key={bar.from} className="fb-cq-out" style={at(bar.to)}>
            <rect
              className="fb-cq-run"
              x="4"
              y={card.h - 5}
              width={card.w - 8}
              height="3"
              rx="1.5"
              style={at(bar.from, { "--length": `${bar.to - bar.from}s` })}
            />
          </g>
        ))}
        {lines === undefined ? null : <Lines lines={lines} />}
        {refusedAt === undefined ? null : (
          <g className="fb-cq-error">
            <g className="fb-cq-in" style={at(refusedAt)}>
              <rect className="fb-cq-card" width={card.w} height={card.h} rx="6" />
              <rect className="fb-cq-outcome" width={card.w} height={card.h} rx="6" />
              <text className="fb-cq-cell fb-cq-strong" x="12" y="24">
                ✗ {name}
              </text>
              <text className="fb-cq-table" x={card.w - 12} y="24" textAnchor="end">
                refused
              </text>
            </g>
          </g>
        )}
      </g>
    </g>
  );
  // one group per move: each element is animated once
  let [lastX, lastY] = [x, y];
  for (const [moveAt, place] of moves) {
    const [toX, toY] = placeOf(layout, place);
    content = (
      <g
        className="fb-cq-shift"
        style={at(moveAt, { "--dx": `${toX - lastX}px`, "--dy": `${toY - lastY}px` })}
      >
        {content}
      </g>
    );
    [lastX, lastY] = [toX, toY];
  }
  return (
    <g className={hue}>
      {end === undefined ? (
        content
      ) : (
        <g className="fb-cq-out" style={at(end)}>
          {content}
        </g>
      )}
    </g>
  );
}

function Empty({ at: [x, y], text }: { at: readonly [number, number]; text?: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect className="fb-cq-empty" width={card.w} height={card.h} rx="6" />
      {text === undefined ? null : (
        <text className="fb-cq-table" x={card.w / 2} y="24" textAnchor="middle">
          {text}
        </text>
      )}
    </g>
  );
}

/** A titled box of one of the columns. */
function Box({ x, y, h, title, note }: { x: number; y: number; h: number; title: string; note?: string }) {
  return (
    <>
      <rect className="fb-cq-card" x={x} y={y} width={column.w} height={h} rx="6" />
      <text className="fb-cq-name" x={x + 12} y={y + 25}>
        {title}
      </text>
      {note === undefined ? null : (
        <text className="fb-cq-table" x={x + column.w - 12} y={y + 25} textAnchor="end">
          {note}
        </text>
      )}
    </>
  );
}

const slotTexts: Partial<Record<Place, string>> = { first: "next", one: "free", two: "free" };

function Scene({
  calls,
  label,
  layout = simple,
  children,
}: {
  calls: readonly Call[];
  label: string;
  layout?: Layout;
  children?: ReactNode;
}) {
  const { height, loading, queue, connections, duckdb, places } = layout;
  const middle = column.left + column.w / 2;
  const [one, two] = connections.map((y) => y + connectionHeight / 2) as [number, number];
  const queueMiddle = queue.y + 71;
  const slots = Object.entries(places) as [Place, readonly [number, number]][];
  return (
    <svg
      viewBox={`0 0 512 ${height}`}
      role="img"
      aria-label={label}
      className="fb-cq-scene mx-auto block h-auto w-full max-w-[560px]"
    >
      <text className="fb-cq-name" x={column.left} y="32">
        Your calls
      </text>
      <path className="fb-cq-wire" d={`M${middle} 84V${queue.y}`} />
      {loading === undefined ? null : (
        <>
          {/* the queries don't load anything: straight to the queue */}
          <path className="fb-cq-wire" d={`M${inLeft} 65H5V${queueMiddle}H${column.left}`} />
          <Box
            x={column.left}
            y={loading}
            h={connectionHeight}
            title="Loading"
            note="up to 16"
          />
        </>
      )}
      <Box x={column.left} y={queue.y} h={queue.h} title="Queue" />
      {children}
      <g className="fb-cq-accent">
        <path className="fb-cq-wire" d={`M${column.left + column.w} ${queueMiddle}H254V${one}H${column.right}`} />
        <path className="fb-cq-wire" d={`M254 ${queueMiddle}V${two}H${column.right}`} />
        <path className="fb-cq-wire" d={`M496 ${one}H506V${duckdb + 27}H496M496 ${two}H506`} />
        {connections.map((y, i) => (
          <Box key={y} x={column.right} y={y} h={connectionHeight} title={`Connection ${i + 1}`} />
        ))}
        <rect className="fb-cq-card" x={column.left} y={duckdb} width="484" height="54" rx="6" />
        <rect className="fb-cq-outcome" x={column.left} y={duckdb} width="484" height="54" rx="6" />
        <text className="fb-cq-name" x={inLeft} y={duckdb + 33}>
          DuckDB
        </text>
        <text className="fb-cq-table" x="482" y={duckdb + 32} textAnchor="end">
          one database, shared
        </text>
      </g>
      {slots.map(([place, position]) =>
        // its own drawing, in children
        place === "client" ? null : (
          <Empty key={place} at={position} text={slotTexts[place]} />
        )
      )}

      {calls.map((call) => (
        <CallCard key={call.name} call={call} layout={layout} />
      ))}
    </svg>
  );
}

/** The queries on two connections, the next ones in the queue. */
export function QueueScene() {
  return (
    <Scene
      calls={queueCalls}
      label="Two queries run, each on its connection. Three others wait in the queue: high priority first, then normal, then low. When a query ends, the first of the queue takes its connection. When the queue is full, a new call is refused, even with a high priority."
    />
  );
}

/** A transaction keeps its connection, the other queries share what is left. */
export function TransactionScene() {
  return (
    <Scene
      calls={transactionCalls}
      label="A transaction takes the first connection and keeps it until its commit. Queries run on the second connection meanwhile. When a second transaction takes it, the next query waits in the queue, until the first transaction commits."
    />
  );
}

/** The sources load on top of the connections, the DuckDB queries wait for one. */
export function CrossQueryScene() {
  return (
    <Scene
      calls={crossCalls}
      layout={withLoading}
      label="Two CrossQuery calls load their sources from your databases, without using one of the two connections. Once loaded, they wait in the queue like any query. When a connection is free, the first one joins its tables, drops them, and gives the connection to the second one."
    >
      <text className="fb-cq-name" x={column.right} y="32">
        Your databases
      </text>
      <path className="fb-cq-wire" d={`M${inRight} 65H254V167H${column.left + column.w}`} />
      <rect className="fb-cq-card" x={inRight} y="46" width={card.w} height={card.h} rx="6" />
      <text className="fb-cq-table" x={inRight + card.w / 2} y="70" textAnchor="middle">
        Postgres, SQL Server
      </text>
    </Scene>
  );
}

/** An export uses a connection to write its file, not to send it. */
export function ExportScene() {
  return (
    <Scene
      calls={exportCalls}
      layout={withLoading}
      label="An export takes a connection and writes its file. It gives the connection back before the client downloads the file: another query uses it. An export of a CrossQuery statement first loads its sources, then waits in the queue for a connection to write its file."
    >
      <text className="fb-cq-name" x={column.right} y="32">
        Client
      </text>
      <Empty at={placeOf(withLoading, "client")} text="download" />
    </Scene>
  );
}

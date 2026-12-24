import type { ReactNode } from "react";

import { at } from "../cross-query/story";
import { queueCalls, transactionCalls, type Call, type Place } from "./story";

/* On the left the calls and their queue, on the right the connections. */
const card = { w: 196, h: 38 };
const queue = { x: 12, y: 118, w: 220, h: 194 };
const connection = { x: 276, w: 220, h: 140 };
const connections = [
  { name: "Connection 1", y: 16 },
  { name: "Connection 2", y: 172 },
];
const duckdb = { x: 12, y: 350, w: 484, h: 54 };
const inQueue = queue.x + 12;
const inConnection = connection.x + 12;

const places: Record<Place, readonly [x: number, y: number]> = {
  call: [inQueue, 46],
  first: [inQueue, 156],
  second: [inQueue, 206],
  third: [inQueue, 256],
  one: [inConnection, 50],
  two: [inConnection, 206],
};

const isRunning = (place: Place) => place === "one" || place === "two";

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
function CallCard({ call }: { call: Call }) {
  const { name, tag, hue, path, end, refusedAt, lines } = call;
  const [[start, from], ...moves] = path;
  const [x, y] = places[from];
  const runAt = path.find(([, place]) => isRunning(place))?.[0];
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
        {runAt === undefined || lines !== undefined ? null : (
          <rect
            className="fb-cq-run"
            x="4"
            y={card.h - 5}
            width={card.w - 8}
            height="3"
            rx="1.5"
            style={at(runAt + 0.7, { "--length": `${(end ?? runAt + 14) - runAt - 0.7}s` })}
          />
        )}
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
    const [toX, toY] = places[place];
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

function Empty({ place, text }: { place: Place; text?: string }) {
  const [x, y] = places[place];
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

function Scene({ calls, label }: { calls: readonly Call[]; label: string }) {
  return (
    <svg
      viewBox="2 0 512 416"
      role="img"
      aria-label={label}
      className="fb-cq-scene mx-auto block h-auto w-full max-w-[560px]"
    >
      <text className="fb-cq-name" x={queue.x} y="32">
        Your calls
      </text>
      <Empty place="call" />

      <path className="fb-cq-wire" d={`M${queue.x + queue.w / 2} 84V${queue.y}`} />
      <rect className="fb-cq-card" {...toRect(queue)} rx="6" />
      <text className="fb-cq-name" x={inQueue} y={queue.y + 26}>
        Queue
      </text>
      <Empty place="first" text="next" />
      <Empty place="second" />
      <Empty place="third" />

      <g className="fb-cq-accent">
        <path className="fb-cq-wire" d={`M${queue.x + queue.w} 189H254V86H${connection.x}`} />
        <path className="fb-cq-wire" d={`M254 189V242H${connection.x}`} />
        <path className="fb-cq-wire" d="M496 86H506V377H496M496 242H506" />
        {connections.map(({ name, y }, i) => (
          <g key={name}>
            <rect className="fb-cq-card" x={connection.x} y={y} width={connection.w} height={connection.h} rx="6" />
            <text className="fb-cq-name" x={inConnection} y={y + 24}>
              {name}
            </text>
            <Empty place={i === 0 ? "one" : "two"} text="free" />
          </g>
        ))}
        <rect className="fb-cq-card" {...toRect(duckdb)} rx="6" />
        <rect className="fb-cq-outcome" {...toRect(duckdb)} rx="6" />
        <text className="fb-cq-name" x={inQueue} y={duckdb.y + 33}>
          DuckDB
        </text>
        <text className="fb-cq-table" x={duckdb.x + duckdb.w - 14} y={duckdb.y + 32} textAnchor="end">
          one database, shared
        </text>
      </g>

      {calls.map((call) => (
        <CallCard key={call.name} call={call} />
      ))}
    </svg>
  );
}

const toRect = ({ x, y, w, h }: typeof queue) => ({ x, y, width: w, height: h });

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

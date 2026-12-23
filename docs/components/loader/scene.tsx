import type { ReactNode } from "react";

import { Database } from "../cross-query/scene";
import { at } from "../cross-query/story";
import { chunks, firstRows, lines, readyAt, source, streamAt, tableAt } from "./story";

/* From top to bottom: the query, the chunk being filled, the table in DuckDB. */
const query = { x: 176, y: 38, w: 308, h: 78 };
const chunk = { x: 176, y: 168, w: 308, h: 96 };
const duckdb = { x: 60, y: 322, w: 440, h: 216 };
const table = { x: duckdb.x + 16, y: duckdb.y + 44, w: duckdb.w - 32 };
const answer = { x: duckdb.x, y: 570, w: duckdb.w, h: 48 };
const middle = query.x + query.w / 2;

const rowHeight = 20;
const lineHeight = 27;
const nameX = 180;
const columns = [
  { name: "id", type: "INTEGER", x: 0, w: nameX },
  { name: "name", type: "VARCHAR", x: nameX, w: table.w - nameX },
];

/** A box per column, with its text. */
function Cells({ y, texts, isHeader = false }: { y: number; texts: string[]; isHeader?: boolean }) {
  return columns.map(({ name, type, x, w }, i) => (
    <g key={name} transform={`translate(${table.x + x} ${y})`}>
      <rect className="fb-cq-block" width={w} height={lineHeight} />
      {isHeader ? <rect className="fb-cq-head" width={w} height={lineHeight} /> : null}
      <text className={`fb-cq-cell ${isHeader ? "fb-cq-strong" : ""}`} x="10" y="18">
        {texts[i]}
      </text>
      {isHeader ? (
        <text className="fb-cq-table" x={w - 10} y="18" textAnchor="end">
          {type}
        </text>
      ) : null}
    </g>
  ));
}

/** A chunk full of rows. */
function Chunk({ first, names, from }: { first: number; names: string[]; from?: number }) {
  return (
    <g transform={`translate(${chunk.x} ${chunk.y})`}>
      <rect className="fb-cq-card" width={chunk.w} height={chunk.h} rx="6" />
      <rect className="fb-cq-outcome" width={chunk.w} height={chunk.h} rx="6" />
      {[0, 1, 2].map((i) => {
        const row = (
          <g transform={`translate(10 ${8 + i * (rowHeight + 2)})`}>
            <rect className="fb-cq-block" width={chunk.w - 20} height={rowHeight} rx="3" />
            <text className="fb-cq-cell" x="8" y="15">
              {(first + i).toLocaleString("en-US")}
            </text>
            <text className="fb-cq-cell" x="100" y="15">
              {names[i] ?? "…"}
            </text>
          </g>
        );
        return from === undefined ? (
          <g key={i}>{row}</g>
        ) : (
          <g key={i} className="fb-cq-in fb-cq-row" style={at(from + i * 0.4)}>
            {row}
          </g>
        );
      })}
      <g className={from === undefined ? undefined : "fb-cq-in"} style={at((from ?? 0) + 1.3)}>
        <text className="fb-cq-table" x={chunk.w / 2} y={chunk.h - 9} textAnchor="middle">
          … up to 2,048 rows
        </text>
      </g>
    </g>
  );
}

/** Shown between two times. */
function Between({ from, to, children }: { from?: number; to?: number; children: ReactNode }) {
  const shown = from === undefined ? children : (
    <g className="fb-cq-in" style={at(from)}>
      {children}
    </g>
  );
  return to === undefined ? shown : (
    <g className="fb-cq-out" style={at(to)}>
      {shown}
    </g>
  );
}

/** A query, its rows by chunks, then the DuckDB table. */
export function LoaderScene() {
  const toDuckdb = duckdb.y + 30 - chunk.y;
  return (
    <svg
      viewBox="40 0 480 630"
      role="img"
      aria-label="A Postgres query gives its rows as a stream. The table is created in DuckDB with the columns id and name. The rows are gathered in chunks of up to 2,048 rows, and each chunk is written at once, up to a million rows. The table can then be queried."
      className="fb-cq-scene mx-auto block h-auto w-full max-w-[540px]"
    >
      {/* 1. the query */}
      <Database x={104} source={source} loads={[{ from: 0.8, to: readyAt - 1 }]} />
      <g className={source.hue}>
        <path className="fb-cq-wire" d={`M140 ${query.y + 45}H${query.x}`} />
        <path
          className="fb-cq-pulse"
          d={`M${query.x} ${query.y + 45}H140`}
          pathLength={100}
          style={at(0.4)}
        />
        <rect className="fb-cq-card" x={query.x} y={query.y} width={query.w} height={query.h} rx="6" />
        <text className="fb-cq-table" x={query.x + 14} y={query.y + 22}>
          your query
        </text>
        {source.sql.map((line, i) => (
          <text key={line} className="fb-cq-code" x={query.x + 14} y={query.y + 45 + i * 19}>
            {line}
          </text>
        ))}
        <path className="fb-cq-wire" d={`M${middle} ${query.y + query.h}V${chunk.y}`} />
      </g>

      {/* 2. the chunk */}
      <rect className="fb-cq-empty" x={chunk.x} y={chunk.y} width={chunk.w} height={chunk.h} rx="6" />
      <Between from={1.6} to={streamAt}>
        <text className="fb-cq-table" x={middle} y={chunk.y + chunk.h / 2 + 4} textAnchor="middle">
          the rows, one after the other
        </text>
      </Between>
      <text className="fb-cq-name" x={duckdb.x} y={chunk.y + chunk.h / 2 - 4}>
        Stream
      </text>
      <text className="fb-cq-table" x={duckdb.x} y={chunk.y + chunk.h / 2 + 14}>
        by chunks
      </text>
      <path className="fb-cq-wire" d={`M${middle} ${chunk.y + chunk.h}V${duckdb.y}`} />

      {/* the chunks go into DuckDB, behind its card: the first one slowly, then faster */}
      <g className={source.hue}>
        {chunks.map((item) =>
          item.id === 0 ? (
            <g key={item.id} className="fb-cq-out" style={at(item.at + 0.5)}>
              <g className="fb-cq-move" style={at(item.at, { "--dy": `${toDuckdb}px` })}>
                <g className="fb-cq-in" style={at(streamAt + 0.2)}>
                  <Chunk first={item.first} names={firstRows} from={streamAt + 0.4} />
                </g>
              </g>
            </g>
          ) : (
            <g
              key={item.id}
              className="fb-cq-slide"
              style={at(item.at, { "--dx": "0px", "--dy": `${toDuckdb}px` })}
            >
              <Chunk first={item.id === chunks.length - 1 ? 999_425 : item.first} names={[]} />
            </g>
          )
        )}
      </g>

      {/* 3. the table */}
      <g className="fb-cq-accent">
        <rect className="fb-cq-card" x={duckdb.x} y={duckdb.y} width={duckdb.w} height={duckdb.h} rx="6" />
        <rect
          className="fb-cq-card-on"
          x={duckdb.x}
          y={duckdb.y}
          width={duckdb.w}
          height={duckdb.h}
          rx="6"
          style={at(readyAt + 0.2)}
        />
        <text className="fb-cq-name" x={table.x} y={duckdb.y + 28}>
          DuckDB
        </text>
        <Between to={tableAt + 0.3}>
          <text className="fb-cq-table" x={middle - 58} y={duckdb.y + 120} textAnchor="middle">
            no table yet
          </text>
        </Between>
        <g className="fb-cq-in" style={at(tableAt + 0.6)}>
          <text className="fb-cq-table" x={table.x + 68} y={duckdb.y + 28}>
            table user
          </text>
          <Cells y={table.y} texts={["id", "name"]} isHeader />
        </g>
        {[{ at: tableAt + 0.8, total: "0" }, ...chunks.map((item) => ({ ...item, at: item.at + 0.75 }))].map(
          (item, i, all) => {
            const next = all[i + 1];
            return (
              <Between key={item.total} from={item.at} {...(next === undefined ? {} : { to: next.at - 0.3 })}>
                <text
                  className="fb-cq-code fb-cq-strong"
                  x={table.x + table.w}
                  y={duckdb.y + 28}
                  textAnchor="end"
                >
                  {item.total} rows
                </text>
              </Between>
            );
          }
        )}
        {lines.map(({ ids, names, chunk: index }, i) => (
          <g key={ids} className="fb-cq-in" style={at((chunks[index]?.at ?? 0) + 0.65)}>
            <Cells y={table.y + (i + 1) * lineHeight} texts={[ids, names]} />
          </g>
        ))}
      </g>

      {/* 4. a query on the table */}
      <g className="fb-cq-accent">
        <g className="fb-cq-in" style={at(readyAt + 0.6)}>
          <path className="fb-cq-wire" d={`M280 ${duckdb.y + duckdb.h}V${answer.y}`} />
          <rect className="fb-cq-card" x={answer.x} y={answer.y} width={answer.w} height={answer.h} rx="6" />
          <text className="fb-cq-cell" x={answer.x + 16} y={answer.y + 29}>
            SELECT count(*) AS total FROM user
          </text>
        </g>
        <path
          className="fb-cq-pulse"
          d={`M280 ${duckdb.y + duckdb.h}V${answer.y}`}
          pathLength={100}
          style={at(readyAt + 1.2)}
        />
        <g className="fb-cq-in" style={at(readyAt + 1.8)}>
          <text
            className="fb-cq-code fb-cq-strong"
            x={answer.x + answer.w - 16}
            y={answer.y + 29}
            textAnchor="end"
          >
            1000000
          </text>
        </g>
      </g>
    </svg>
  );
}

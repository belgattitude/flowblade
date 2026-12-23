import type { ReactNode } from "react";

import {
  backToFront,
  Canvas,
  Database,
  exit,
  places,
  Platform,
  ResultTable,
  SourceTable,
  SourceWire,
  wire,
} from "./scene";
import { at, csvAt, excelAt, parquetAt, results, sources } from "./story";

/** The rows load at once here: the story is about the files. */
const shift = -2.6;
const card = { y: 428, w: 148, h: 122 };
const line = 19;

const rows = [["name", "total"], ...results.map(({ user, total }) => [user, total])];

/** One line of text per row. */
const Csv = () =>
  rows.map((cells, i) => (
    <text key={i} className="fb-cq-cell" y={i * line + 13}>
      {cells.join(",")}
    </text>
  ));

/** One block per column. */
const Parquet = () =>
  [0, 1].map((column) => (
    <g key={column} transform={`translate(${column * 64} 0)`}>
      <rect className="fb-cq-block" width="56" height={line * 3} rx="3" />
      {rows.map((cells, i) => (
        <text
          key={i}
          className={`fb-cq-cell ${i === 0 ? "fb-cq-strong" : ""}`}
          x="7"
          y={i * line + 14}
        >
          {cells[column]}
        </text>
      ))}
    </g>
  ));

/** A grid, with its header. */
const Excel = () => (
  <>
    <rect className="fb-cq-head" width="120" height={line} />
    {rows.map((cells, i) =>
      cells.map((cell, column) => (
        <g key={cell} transform={`translate(${column * 60} ${i * line})`}>
          <rect className="fb-cq-block" width="60" height={line} fillOpacity="0" />
          <text className="fb-cq-cell" x="6" y="14">
            {cell}
          </text>
        </g>
      ))
    )}
  </>
);

const files: { name: string; to: string; start: number; x: number; Preview: () => ReactNode }[] = [
  { name: "sales.csv", to: "download", start: csvAt, x: 46, Preview: Csv },
  { name: "sales.parquet", to: "object storage", start: parquetAt, x: 206, Preview: Parquet },
  { name: "sales.xlsx", to: "file on disk", start: excelAt, x: 366, Preview: Excel },
];

/** One statement, written by DuckDB in three formats. */
export function ExportScene() {
  return (
    <Canvas
      height={560}
      label="DuckDB joins the rows of Postgres, SQL Server and Databricks, then writes the result as a CSV download, a Parquet file in an object storage and an Excel file on disk."
    >
      {files.map(({ name, x }) => (
        <path key={name} className="fb-cq-wire" d={wire(exit, [x + card.w / 2, card.y])} />
      ))}
      <Platform />
      {backToFront.map((i) => (
        <SourceWire key={i} index={i} calls={[0.4]} />
      ))}
      {backToFront.map((i) => (
        <Database
          key={i}
          x={places[i].x}
          source={sources[i]}
          loads={[{ from: 0.9, to: (sources[i].rows.at(-1)?.at ?? 0) + shift }]}
        />
      ))}
      {backToFront.map((i) => (
        <g key={i} className={sources[i].hue}>
          <SourceTable index={i} headerAt={0.6 + i * 0.12} shift={shift} matches={() => []} />
        </g>
      ))}

      <g className="fb-cq-accent">
        {files.reduce<ReactNode>(
          (table, { start }) => (
            <g className="fb-cq-match" style={at(start + 0.2)}>
              {table}
            </g>
          ),
          <ResultTable
            headerAt={4.3}
            rows={results.map((row, i) => ({ ...row, at: 4.5 + i * 0.2 }))}
          />
        )}
        {files.map(({ name, to, start, x, Preview }) => (
          <g key={name}>
            <path
              className="fb-cq-pulse"
              d={wire(exit, [x + card.w / 2, card.y])}
              pathLength={100}
              style={at(start + 0.6)}
            />
            <rect className="fb-cq-card" x={x} y={card.y} width={card.w} height={card.h} rx="6" />
            <rect
              className="fb-cq-card-on"
              x={x}
              y={card.y}
              width={card.w}
              height={card.h}
              rx="6"
              style={at(start + 1.2)}
            />
            <text className="fb-cq-cell fb-cq-strong" x={x + 14} y={card.y + 22}>
              {name}
            </text>
            <text className="fb-cq-table" x={x + 14} y={card.y + 39}>
              {to}
            </text>
            <g className="fb-cq-in" style={at(start + 1.4)}>
              <g transform={`translate(${x + 14} ${card.y + 52})`}>
                <Preview />
              </g>
            </g>
          </g>
        ))}
      </g>
    </Canvas>
  );
}

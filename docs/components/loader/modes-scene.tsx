import type { ReactNode } from "react";

import {
  Canvas,
  cell,
  flightSeconds,
  gap,
  Line,
  lineDepth,
  lineHeight,
  Platform,
  platform,
  project,
  wire,
  type Point,
} from "../cross-query/scene";
import { at } from "../cross-query/story";
import { modeStarts, outcomes } from "./story";

const depth = platform - gap * 2;
const areas = [
  { key: "existing", title: "the table exists", x: gap, card: 46 },
  { key: "missing", title: "it doesn't exist", x: gap * 2 + cell, card: 286 },
] as const;
const pitch = 34;
const existingRows: [string, string][] = [
  ["1", "Ada"],
  ["2", "Grace"],
];
const newRows: [string, string][] = [
  ["3", "Alan"],
  ["4", "Edsger"],
];
const rowsCard = { x: 200, y: 8, w: 160, h: 74 };
const from: Point = [280, rowsCard.y + rowsCard.h];
const card = { y: 412, w: 228, h: 64 };

/** Shown from the start of a step to the next one. */
function During({ step, children }: { step: number; children: ReactNode }) {
  const end = modeStarts[step + 1];
  const start = modeStarts[step] ?? 0;
  const shown = (
    <g className="fb-cq-in" style={at(start)}>
      {children}
    </g>
  );
  return end === undefined ? shown : (
    <g className="fb-cq-out" style={at(end - 0.4)}>
      {shown}
    </g>
  );
}

const lineAt = (x: number, line: number, text: [string, string]) => (
  <Line slot={[x, gap + line * pitch]} line={0} text={text} />
);

/** The same two rows, loaded with each mode: with and without the table. */
export function ModesScene() {
  return (
    <Canvas
      height={490}
      label="Two rows are loaded with each mode. When the table exists: create fails, createOrReplace replaces its rows, createIfNotExists and append add to them. When it doesn't exist: append fails, the others create it."
    >
      <Platform areas={areas.map(({ x }) => ({ x, y: gap, w: cell, d: depth }))} />
      {areas.map(({ key, x }) => (
        <path
          key={key}
          className="fb-cq-wire"
          d={wire(from, project(x + cell / 2, gap))}
        />
      ))}
      <rect
        className="fb-cq-card"
        x={rowsCard.x}
        y={rowsCard.y}
        width={rowsCard.w}
        height={rowsCard.h}
        rx="6"
      />
      <text className="fb-cq-table" x={rowsCard.x + 14} y={rowsCard.y + 21}>
        rows to load
      </text>
      {newRows.map(([id, name], i) => (
        <text key={id} className="fb-cq-cell" x={rowsCard.x + 14} y={rowsCard.y + 42 + i * 19}>
          {id}
          <tspan dx="14">{name}</tspan>
        </text>
      ))}

      {outcomes.map(({ mode, isReplaced = false, ...outcome }, step) => {
        const start = modeStarts[step] ?? 0;
        return (
          <During key={mode} step={step}>
            {areas.toReversed().map(({ key, title, x, card: cardX }) => {
              const { isOk, text } = outcome[key];
              const isExisting = key === "existing";
              const first = isExisting && !isReplaced ? 3 : 1;
              const oldTable = isExisting ? (
                <g className="fb-cq-muted">
                  <g className="fb-cq-header">{lineAt(x, 0, ["user", ""])}</g>
                  {existingRows.map((row, i) => (
                    <g key={row[0]}>{lineAt(x, i + 1, row)}</g>
                  ))}
                </g>
              ) : null;
              return (
                <g key={key}>
                  {isReplaced && oldTable !== null ? (
                    <g className="fb-cq-drop" style={at(start + 0.8)}>
                      {oldTable}
                    </g>
                  ) : (
                    oldTable
                  )}
                  <g className="fb-cq-accent">
                    {isOk && (isReplaced || !isExisting) ? (
                      <g className="fb-cq-in fb-cq-header" style={at(start + (isExisting ? 1.5 : 0.9))}>
                        {lineAt(x, 0, ["user", ""])}
                      </g>
                    ) : null}
                    {isOk
                      ? newRows.map((row, i) => {
                          const [toX, toY] = project(
                            x + cell / 2,
                            gap + (first + i) * pitch + lineDepth / 2,
                            lineHeight
                          );
                          const flight = start + 1.7 + i * 0.35;
                          return (
                            <g
                              key={row[0]}
                              className="fb-cq-fly-x"
                              style={at(flight, { "--dx": `${from[0] - toX}px` })}
                            >
                              <g
                                className="fb-cq-fly-y"
                                style={at(flight, { "--dy": `${from[1] - toY}px` })}
                              >
                                {lineAt(x, first + i, row)}
                              </g>
                            </g>
                          );
                        })
                      : null}
                  </g>
                  <g className={isOk ? "fb-cq-accent" : "fb-cq-error"}>
                    <rect className="fb-cq-card" x={cardX} y={card.y} width={card.w} height={card.h} rx="6" />
                    <g
                      className="fb-cq-in"
                      style={at(start + (isOk ? 2.2 + flightSeconds : 1.2))}
                    >
                      <rect className="fb-cq-outcome" x={cardX} y={card.y} width={card.w} height={card.h} rx="6" />
                      <text className="fb-cq-cell fb-cq-strong" x={cardX + 16} y={card.y + 47}>
                        {isOk ? "✓" : "✗"} {text}
                      </text>
                    </g>
                    <text className="fb-cq-table" x={cardX + 16} y={card.y + 24}>
                      {title}
                    </text>
                  </g>
                </g>
              );
            })}
          </During>
        );
      })}
    </Canvas>
  );
}

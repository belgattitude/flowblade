import type { QMeta, QMetaSpan } from "@flowblade/core";
import type { FC } from "react";

type Props = { meta: QMeta };

const spanDetail = (span: QMetaSpan): string => {
  if ("tableName" in span) {
    const name = span.alias ?? span.tableName;
    return span.sourceDatabase === undefined
      ? name
      : `${name} (${span.sourceDatabase})`;
  }
  return span.type === "sql" ? "DuckDB query" : "";
};

/** Timings of the materializations and of the final DuckDB query */
export const SpansPanel: FC<Props> = ({ meta }) => {
  const spans = meta.getSpans();
  const total = meta.getTotalTimeMs();
  return (
    <div className="rounded-md border p-4">
      <h2 className="text-sm font-semibold">
        Spans {meta.name === undefined ? "" : <code>({meta.name})</code>}
      </h2>
      <table className="mt-2 w-full text-left text-sm">
        <thead className="text-muted-foreground">
          <tr>
            <th className="py-1 font-medium">Type</th>
            <th className="py-1 font-medium">Detail</th>
            <th className="py-1 font-medium">Origin</th>
            <th className="py-1 text-right font-medium">Rows</th>
            <th className="py-1 text-right font-medium">Time</th>
          </tr>
        </thead>
        <tbody>
          {spans.map((span, i) => (
            <tr key={i} className="border-t">
              <td className="py-1">{span.type}</td>
              <td className="py-1">{spanDetail(span)}</td>
              <td className="py-1">
                {"origin" in span ? (span.origin ?? "") : ""}
              </td>
              <td className="py-1 text-right tabular-nums">
                {"affectedRows" in span ? span.affectedRows : ""}
              </td>
              <td className="py-1 text-right tabular-nums">{span.timeMs} ms</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t font-medium">
            <td className="py-1" colSpan={4}>
              Total
            </td>
            <td className="py-1 text-right tabular-nums">{total} ms</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
};

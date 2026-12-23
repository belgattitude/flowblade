import type { ReactNode } from "react";

import { at } from "../cross-query/story";
import { ddlAt, mismatchAt, schemaAt } from "./story";

const K = ({ children }: { children: ReactNode }) => <span className="k">{children}</span>;
const S = ({ children }: { children: ReactNode }) => <span className="s">{children}</span>;

function Panel({ title, hue, children }: { title: string; hue: string; children: ReactNode }) {
  return (
    <section className={`fb-cq-panel ${hue}`} aria-label={title}>
      <p className="fb-cq-panel-title">
        <span className="fb-cq-dot" />
        {title}
      </p>
      {children}
    </section>
  );
}

const columns = [
  { name: "id", row: "number", zod: "z.int32()", sql: "INTEGER" },
  { name: "name", row: "string", zod: "z.string()", sql: "VARCHAR" },
];

/** One schema, between the types of the query and the ones of the table. */
export function Types() {
  return (
    <div className="fb-cq-technical">
      <div className="fb-cq-sources">
        <Panel title="Type of the rows" hue="fb-cq-postgres">
          <pre className="fb-code fb-cq-sql fb-cq-in" style={at(0.5)}>
            &#123;{"\n"}
            {columns.map(({ name, row }) => (
              <span key={name}>
                {"  "}
                {name}: <K>{row}</K>;{"\n"}
              </span>
            ))}
            &#125;
          </pre>
        </Panel>
        <Panel title="Zod schema" hue="fb-cq-accent">
          <pre className="fb-code fb-cq-sql fb-cq-in" style={at(schemaAt + 0.3)}>
            z.object(&#123;{"\n"}
            {columns.map(({ name, zod }) => (
              <span key={name}>
                {"  "}
                {name}: {zod},{"\n"}
              </span>
            ))}
            &#125;)
          </pre>
        </Panel>
        <Panel title="DuckDB table" hue="fb-cq-mssql">
          <pre className="fb-code fb-cq-sql fb-cq-in" style={at(ddlAt + 0.3)}>
            <K>CREATE TABLE</K> user ({"\n"}
            {columns.map(({ name, sql }, i) => (
              <span key={name}>
                {"  "}
                {name} <K>{sql} NOT NULL</K>
                {i === 0 ? "," : ""}
                {"\n"}
              </span>
            ))}
            )
          </pre>
        </Panel>
      </div>
      <div className="fb-cq-duckdb">
        <Panel title="Column by column" hue="fb-cq-accent">
          <table className="fb-code mt-2">
            <thead>
              <tr>
                {["column", "row", "schema", "table"].map((title) => (
                  <th key={title} scope="col">
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {columns.map(({ name, row, zod, sql }, i) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td>
                    <span className="fb-cq-in" style={at(0.9 + i * 0.4)}>{row}</span>
                  </td>
                  <td>
                    <span className="fb-cq-in" style={at(schemaAt + 1 + i * 0.6)}>
                      {zod} <span className="fb-cq-ref">✓</span>
                    </span>
                  </td>
                  <td>
                    <span className="fb-cq-in" style={at(ddlAt + 0.9 + i * 0.5)}>{sql}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel title="When name can be null" hue="fb-cq-error">
          <div className="fb-cq-in" style={at(mismatchAt + 0.3)}>
            <pre className="fb-code fb-cq-sql">
              rows: &#123; name: <K>string | null</K> &#125;{"\n"}
              <span className="e">
                ✗ Type <S>&apos;string | null&apos;</S> is not assignable to type <S>&apos;string&apos;</S>.
              </span>
            </pre>
          </div>
        </Panel>
      </div>
    </div>
  );
}
